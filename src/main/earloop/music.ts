/* eslint no-await-in-loop: off -- Music feedback must be sampled serially. */
/* eslint default-param-last: off -- The optional token follows optional command arguments. */
import { execFile } from 'child_process';
import { MusicState, Track, validRange } from '../../earloop/model';

// Fixed source; all external values are argv, never interpolated into executable code.
const script = `function run(argv) {
 const m = Application('com.apple.Music');
 if (!m.running()) throw Error('Open Music and choose a track.');
 const action = argv[0];
 if (action === 'playlists') return JSON.stringify(m.userPlaylists().map(p => ({id:p.persistentID(),title:p.name()})));
 if (action === 'tracks') {
   const p = m.userPlaylists.whose({persistentID:argv[1]})();
   if (!p.length) throw Error('Playlist not found.');
   const ts = p[0].tracks();
   return JSON.stringify(ts.map(t => ({id:t.persistentID(),title:t.name(),artist:t.artist(),duration:t.duration()})));
 }
 if (action === 'choose') {
   const ts = m.libraryPlaylists[0].tracks.whose({persistentID:argv[1]})();
   if (!ts.length) throw Error('This track is unavailable. Choose a track in Music.');
   m.play(ts[0]);
 }
 const t = m.currentTrack();
 const id = t.persistentID();
 if (action === 'start' || action === 'pause') {
   if (id !== argv[1]) throw Error('Music switched tracks. Playback control stopped.');
   if (action === 'start') { m.play(); m.playerPosition = Number(argv[2]); }
   else { m.pause(); }
 }
 return JSON.stringify({track:{id:id,title:t.name(),artist:t.artist(),duration:t.duration()},position:m.playerPosition(),state:m.playerState()});
}`;

export class MusicPlayback {
  private tail: Promise<unknown> = Promise.resolve();

  private generation = 0;

  private owned: string | null = null;

  private connected = false;

  private run<T>(action: string, args: string[] = [], token?: number): Promise<T> {
    const job = this.tail
      .catch(() => {})
      .then(() => {
        if (token !== undefined && token !== this.generation) throw new Error('Playback canceled.');
        if (process.platform !== 'darwin') throw new Error('Music control requires macOS.');
        return new Promise<T>((resolve, reject) => {
          execFile(
            '/usr/bin/osascript',
            ['-l', 'JavaScript', '-e', script, action, ...args],
            { timeout: 8000, maxBuffer: 8 * 1024 * 1024 },
            (err, stdout, stderr) => {
              if (err)
                reject(
                  new Error(
                    stderr.includes('-1743')
                      ? 'Music automation permission is required. Allow EarLoop to control Music in System Settings → Privacy & Security → Automation.'
                      : stderr.trim() || 'The Music request timed out or was unavailable.'
                  )
                );
              else {
                try {
                  resolve(JSON.parse(stdout));
                } catch {
                  reject(new Error('Could not read the response from Music.'));
                }
              }
            }
          );
        });
      });
    this.tail = job;
    return job;
  }

  async connect(): Promise<MusicState> {
    const value = await this.run<MusicState>('state');
    this.connected = true;
    return value;
  }

  async state(): Promise<MusicState> {
    if (!this.connected) throw new Error('Connect to Music first.');
    return this.run('state');
  }

  async playlists(): Promise<{ id: string; title: string }[]> {
    if (!this.connected) throw new Error('Connect to Music first.');
    return this.run('playlists');
  }

  async tracks(id: string): Promise<Track[]> {
    if (!this.connected) throw new Error('Connect to Music first.');
    return this.run('tracks', [id]);
  }

  async choose(id: string): Promise<MusicState> {
    if (!this.connected) throw new Error('Connect to Music first.');
    await this.stop();
    return this.run('choose', [id]);
  }

  cancel(): void {
    this.generation += 1;
    this.owned = null;
  }

  async stop(): Promise<void> {
    const id = this.owned;
    this.cancel();
    const token = this.generation;
    if (id) await this.run('pause', [id], token);
  }

  async phrase(track: Track, a: number, b: number): Promise<void> {
    if (!this.connected) throw new Error('Connect to Music first.');
    if (!validRange(a, b, track.duration))
      throw new Error('Set a valid phrase range within the track duration.');
    await this.stop();
    this.generation += 1;
    const token = this.generation;
    this.owned = track.id;
    try {
      const start = await this.run<MusicState>('start', [track.id, String(a)], token);
      // Music may return the old paused position before its asynchronous seek lands.
      const seekStarted = performance.now();
      let settling = Math.abs(start.position - a) > 0.35;
      let previous = start.position;
      let sampled = performance.now();
      let advanced = sampled;
      while (token === this.generation) {
        await new Promise((resolve) => {
          setTimeout(resolve, 180);
        });
        if (token !== this.generation) throw new Error('Playback canceled.');
        const s = await this.run<MusicState>('state', [], token);
        const now = performance.now();
        if (s.track.id !== track.id || s.state !== 'playing')
          throw new Error('The track or playback state changed. Playback control stopped.');
        const wasSettling = settling;
        if (settling) {
          if (now - seekStarted > 3000)
            throw new Error('Music could not seek to the start of the phrase. Try again.');
          const expected = a + (now - seekStarted) / 1000;
          settling = Math.abs(s.position - expected) > 0.8;
          previous = s.position;
          sampled = now;
          advanced = now;
        }
        if (!settling) {
          if (
            !wasSettling &&
            (s.position < previous - 0.7 || s.position - previous > (now - sampled) / 1000 + 1.5)
          )
            throw new Error('A manual seek was detected. Playback control stopped.');
          if (s.position > previous + 0.02) advanced = now;
          if (now - advanced > 6000)
            throw new Error('Music playback stalled. Playback control stopped.');
          if (s.position >= b) {
            await this.run('pause', [track.id], token);
            return;
          }
          previous = s.position;
          sampled = now;
        }
      }
      throw new Error('Playback canceled.');
    } finally {
      if (token === this.generation) this.owned = null;
    }
  }
}

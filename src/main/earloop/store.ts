import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { Archive, newSession } from '../../earloop/model';
import { isScoreBpm } from '../../earloop/score';

export class PracticeStore {
  value: Archive;

  readonly file: string;

  warning = '';

  constructor(directory: string) {
    fs.mkdirSync(directory, { recursive: true });
    this.file = path.join(directory, 'earloop.json');
    this.value = { version: 1, active: newSession(randomUUID()), history: [] };
    if (fs.existsSync(this.file)) {
      try {
        this.value = this.read(this.file);
      } catch {
        const recovery = `${this.file}.damaged-${Date.now()}`;
        fs.copyFileSync(this.file, recovery);
        try {
          this.value = this.read(`${this.file}.bak`);
          this.warning =
            'The practice archive was restored from its backup. The damaged file was retained.';
        } catch {
          throw new Error(
            'Could not read the practice archive. The original file was retained. Restore earloop.json or its backup.'
          );
        }
      }
    }
    if (this.value.active.step === 'record') this.value.active.step = 'explore';
  }

  private read(file: string): Archive {
    const value = JSON.parse(fs.readFileSync(file, 'utf8')) as Archive;
    if (
      value.version !== 1 ||
      !value.active?.id ||
      !Array.isArray(value.active.takes) ||
      !Array.isArray(value.history)
    )
      throw new Error('Unsupported practice archive');
    return value;
  }

  rememberTrackTempo(trackId: string, bpm: unknown): boolean {
    if (!isScoreBpm(bpm)) throw new Error('Enter a tempo between 20 and 300 BPM.');
    const previous = this.value;
    if (previous.trackTempos?.[trackId] === bpm) return false;
    if (
      previous.active.track?.id !== trackId &&
      !previous.history.some((session) => session.track?.id === trackId)
    )
      throw new Error('Track not found.');

    this.value = { ...previous, trackTempos: { ...previous.trackTempos, [trackId]: bpm } };
    try {
      this.save();
    } catch (error) {
      this.value = previous;
      throw error;
    }
    return true;
  }

  save(): void {
    const temporary = `${this.file}.tmp`;
    const bytes = JSON.stringify(this.value, null, 2);
    if (fs.existsSync(this.file)) fs.copyFileSync(this.file, `${this.file}.bak`);
    fs.writeFileSync(temporary, bytes, { mode: 0o600 });
    fs.renameSync(temporary, this.file);
  }
}

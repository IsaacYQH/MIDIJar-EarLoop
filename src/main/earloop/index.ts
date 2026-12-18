/* eslint no-bitwise: off -- MIDI status and SMF bytes require bit masks. */
import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { manager } from '../midi';
import { MidiInputDevice } from '../midi/MidiInputDevice';
import { MidiMessage } from '../types';
import {
  complete,
  getSongScore,
  midiFile,
  newSession,
  partLabel,
  RATING_LABELS,
  Recorder,
  Session,
  Take,
  Track,
  upsert,
  validRange,
} from '../../earloop/model';
import { followMusic } from '../../earloop/followMusic';
import { scoreMusicXml } from '../../earloop/musicxml';
import {
  isScoreBpm,
  isScoreMeter,
  MAX_SCORE_NOTES,
  MAX_SONG_SCORE_NOTES,
  validateScore,
} from '../../earloop/score';
import scoreMidi from '../../earloop/scoreMidi';
import { PracticeStore } from './store';
import { MusicPlayback } from './music';

const music = new MusicPlayback();
let store: PracticeStore | null = null;
let input: MidiInputDevice | null = null;
let recorder: Recorder | null = null;
let started = 0;
let recordingTimer: ReturnType<typeof setTimeout> | null = null;
let notice = '';
let revision = 0;
let operations = 0;
const getStore = () => {
  if (!store) store = new PracticeStore(path.join(app.getPath('appData'), 'MIDI Jar EarLoop'));
  return store;
};
const snapshot = () => ({
  ...getStore().value,
  recording: !!recorder,
  device: input?.name ?? '',
  notice: notice || getStore().warning,
});
const broadcast = (channel: string, value: unknown) =>
  BrowserWindow.getAllWindows().forEach((w) => w.webContents.send(channel, value));
const save = () => {
  getStore().save();
  broadcast('earloop:changed', snapshot());
};
function endRecording(): Take | null {
  if (recordingTimer) clearTimeout(recordingTimer);
  recordingTimer = null;
  if (!recorder) return null;
  const take = recorder.finish((performance.now() - started) / 1000, randomUUID());
  recorder = null;
  const { active } = getStore().value;
  if (take.notes.length) {
    active.takes.push(take);
    active.compared = false;
    active.step = 'compare';
  } else {
    active.step = 'explore';
    notice = 'No notes were received. Check your MIDI keyboard connection.';
  }
  save();
  return take;
}
function receive(message: MidiMessage, timestamp: number, device: string): void {
  const kind = message[0] & 0xf0;
  if (![0x80, 0x90, 0xb0].includes(kind)) return;
  const event = {
    time: (timestamp - started) / 1000,
    message: [...message] as MidiMessage,
    source: `midi:${device}`,
  };
  recorder?.receive(event);
  BrowserWindow.getAllWindows().forEach((w) =>
    w.webContents.send('midi:message:earloop', message, timestamp, device)
  );
  const liveScore =
    recorder && kind !== 0xb0 && event.time >= 0
      ? {
          sessionId: getStore().value.active.id,
          notes: recorder.preview(event.time, MAX_SCORE_NOTES + 1),
        }
      : undefined;
  broadcast('earloop:midi', { ...event, time: timestamp / 1000, liveScore });
}
function disconnect(): void {
  endRecording();
  input?.unregister(receive);
  input = null;
  broadcast('earloop:reset', null);
}
manager.on('refreshed', () => {
  if (input && (!input.connected || input.error)) {
    notice = 'The MIDI device disconnected. Select a device to continue.';
    disconnect();
    broadcast('earloop:changed', snapshot());
  }
});

/** Only the local desktop window can use these endpoints; never exposed to the overlay server. */
export function bindEarLoop(window: BrowserWindow): void {
  // The allowlisted IPC dispatch table has heterogeneous, separately typed arguments.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const methods: Record<string, (...args: any[]) => unknown> = {
    load: () => snapshot(),
    connect: () => music.connect(),
    position: () => music.state(),
    sync: async () => {
      if (recorder || operations) return snapshot();
      const before = revision;
      const state = await music.state();
      if (recorder || operations || before !== revision) return snapshot();
      const s = getStore();
      const next = followMusic(s.value, state, randomUUID());
      if (next !== s.value) {
        music.cancel();
        broadcast('earloop:reset', null);
        s.value = next;
        notice = 'Synced with the new track. The previous practice is in History.';
        revision += 1;
        save();
      }
      return snapshot();
    },
    playlists: () => music.playlists(),
    tracks: (id: string) => music.tracks(id),
    choose: (id: string) => music.choose(id),
    phrase: async () => {
      const { active } = getStore().value;
      if (!active.track) throw new Error('Connect to Music and select a track.');
      if (recorder) throw new Error('Stop recording first.');
      if (!active.completedAt) {
        active.step = 'listen';
        save();
      }
      await music.phrase(active.track, active.a, active.b);
      if (!active.completedAt) {
        active.listened = true;
        active.step = 'recall';
        save();
      }
      return snapshot();
    },
    stop: async () => {
      endRecording();
      broadcast('earloop:reset', null);
      await music.stop();
      return snapshot();
    },
    device: (name: string) => {
      disconnect();
      notice = '';
      if (name) {
        const device = manager.inputs.get(name);
        if (!device?.connected) throw new Error('The selected MIDI device is unavailable.');
        input = device;
        input.register(receive);
        if (input.error) {
          disconnect();
          throw new Error('Could not open the selected MIDI device.');
        }
      }
      broadcast('earloop:changed', snapshot());
      return snapshot();
    },
    record: () => {
      const { active } = getStore().value;
      if (recorder) throw new Error('Recording is already in progress.');
      if (!input?.connected || input.error)
        throw new Error('Connect a keyboard and select a MIDI input.');
      if (active.completedAt) throw new Error('Start a new phrase first.');
      if (!active.track || !validRange(active.a, active.b, active.track.duration))
        throw new Error('Set a valid phrase range first.');
      recorder = new Recorder();
      started = performance.now();
      active.step = 'record';
      notice = '';
      save();
      recordingTimer = setTimeout(() => {
        notice = 'The take reached 10 minutes and was saved automatically.';
        endRecording();
      }, 600000);
      return snapshot();
    },
    restartTake: () => {
      if (!recorder) throw new Error('There is no take in progress.');
      if (!input?.connected || input.error)
        throw new Error('Connect a keyboard and select a MIDI input.');
      if (recordingTimer) clearTimeout(recordingTimer);
      recordingTimer = null;
      recorder = null;
      broadcast('earloop:reset', null);
      return methods.record();
    },
    finishTake: () => {
      endRecording();
      return snapshot();
    },
    patch: (patch: Partial<Session>) => {
      const { active } = getStore().value;
      if (recorder || active.completedAt) throw new Error('Stop recording or start a new phrase.');
      if (patch.track !== undefined) {
        const t = patch.track as Track;
        if (
          !t ||
          typeof t.id !== 'string' ||
          typeof t.title !== 'string' ||
          !Number.isFinite(t.duration) ||
          t.duration <= 0 ||
          !validRange(patch.a ?? active.a, patch.b ?? active.b, t.duration)
        )
          throw new Error('Invalid track information.');
        if ((active.takes.length || active.score?.length) && active.track?.id !== t.id)
          throw new Error('This phrase already has a take or score. Start a new phrase.');
        active.track = t;
        active.listened = false;
        active.compared = false;
      }
      if (patch.a !== undefined || patch.b !== undefined) {
        const a = patch.a ?? active.a;
        const b = patch.b ?? active.b;
        if (!active.track || !validRange(a, b, active.track.duration))
          throw new Error('Set a valid phrase range within the track duration.');
        if (a !== active.a || b !== active.b) {
          active.listened = false;
          active.compared = false;
        }
        active.a = a;
        active.b = b;
      }
      if (patch.recalled === true) {
        active.recalled = true;
        active.step = 'explore';
      }
      if (patch.compared === true) {
        active.compared = true;
        active.step = 'reflect';
      }
      if (
        patch.selfRating !== undefined &&
        ['', '基本找到', '还不确定', '太难了'].includes(patch.selfRating)
      )
        active.selfRating = patch.selfRating;
      if (typeof patch.memo === 'string') active.memo = patch.memo.slice(0, 10000);
      if (typeof patch.target === 'string') active.target = patch.target.slice(0, 100);
      save();
      return snapshot();
    },
    rememberTrackTempo: (trackId: unknown, bpm: unknown) => {
      if (typeof trackId !== 'string' || !trackId) throw new Error('Track not found.');
      if (getStore().rememberTrackTempo(trackId, bpm)) broadcast('earloop:changed', snapshot());
    },
    saveScore: (id: string, value: unknown, meter?: unknown, bpm?: unknown, takeId?: unknown) => {
      const s = getStore();
      const previous = s.value;
      const active = previous.active.id === id;
      const session = active ? previous.active : previous.history.find((item) => item.id === id);
      if (!session?.track) throw new Error('Practice phrase not found.');
      if (meter !== undefined && !isScoreMeter(meter)) throw new Error('Invalid time signature.');
      if (bpm !== undefined && !isScoreBpm(bpm)) throw new Error('Invalid tempo.');
      const trackId = session.track.id;
      const saved = getSongScore(previous, trackId);
      if (
        takeId !== undefined &&
        (typeof takeId !== 'string' || takeId !== session.takes.at(-1)?.id)
      )
        throw new Error('This take is no longer available.');
      if (typeof takeId === 'string' && saved?.takeIds.includes(takeId))
        throw new Error('This take is already in the song score.');
      const updated = {
        score: validateScore(value, MAX_SONG_SCORE_NOTES),
        meter: meter ?? saved?.meter,
        bpm: bpm ?? saved?.bpm,
        takeIds: [...(saved?.takeIds ?? []), ...(typeof takeId === 'string' ? [takeId] : [])],
      };
      s.value = {
        ...previous,
        songScores: { ...previous.songScores, [trackId]: updated },
      };
      try {
        s.save();
      } catch (error) {
        s.value = previous;
        throw error;
      }
      const next = snapshot();
      broadcast('earloop:changed', next);
      return next;
    },
    editNote: (id: string, pitch: number | null) => {
      const { active } = getStore().value;
      if (recorder || active.completedAt) throw new Error('Stop recording first.');
      const take = active.takes.at(-1);
      if (!take) throw new Error('This phrase has no recording.');
      if (pitch === null) take.notes = take.notes.filter((n) => n.id !== id);
      else if (Number.isInteger(pitch) && pitch >= 0 && pitch <= 127)
        take.notes = take.notes.map((n) => (n.id === id ? { ...n, pitch } : n));
      active.compared = false;
      save();
      return snapshot();
    },
    restoreTake: () => {
      const { active } = getStore().value;
      if (recorder || active.completedAt) throw new Error('Stop recording first.');
      const take = active.takes.at(-1);
      if (take) take.notes = take.originalNotes.map((n) => ({ ...n }));
      active.compared = false;
      save();
      return snapshot();
    },
    complete: (manual: boolean) => {
      if (recorder) throw new Error('Stop recording first.');
      const s = getStore();
      s.value.active = complete(s.value.active, manual);
      s.value.history = upsert(s.value.history, s.value.active);
      save();
      return snapshot();
    },
    fresh: async () => {
      endRecording();
      await music.stop();
      const s = getStore();
      if (s.value.active.track) s.value.history = upsert(s.value.history, s.value.active);
      s.value.active = newSession(randomUUID());
      notice = '';
      save();
      return snapshot();
    },
    resume: async (id: string) => {
      endRecording();
      await music.stop();
      const s = getStore();
      const old = s.value.history.find((h) => h.id === id);
      if (!old) throw new Error('Practice entry not found.');
      if (s.value.active.track) s.value.history = upsert(s.value.history, s.value.active);
      s.value.active = old.completedAt
        ? {
            ...newSession(randomUUID()),
            track: old.track,
            a: old.a,
            b: old.b,
            target: old.target,
            score: old.score?.map((note) => ({ ...note })),
            scoreMeter: old.scoreMeter,
            scoreBpm: old.scoreBpm,
          }
        : JSON.parse(JSON.stringify(old));
      notice = 'Phrase restored. Select the same track in Music and reconnect.';
      save();
      return snapshot();
    },
    export: async (format: 'json' | 'mid' | 'md') => {
      if (!['json', 'mid', 'md'].includes(format)) throw new Error('Unsupported format.');
      const { active } = getStore().value;
      const result = await dialog.showSaveDialog(window, {
        defaultPath: `EarLoop-${active.id.slice(0, 8)}.${format}`,
        filters: [{ name: format, extensions: [format] }],
      });
      if (result.canceled || !result.filePath) return false;
      let data: string | Buffer;
      if (format === 'mid') {
        const take = active.takes.at(-1);
        if (!take?.events.length) throw new Error('This phrase has no original take.');
        data = Buffer.from(midiFile(take.events));
      } else if (format === 'json') data = JSON.stringify(getStore().value, null, 2);
      else
        data = `# Transcription Practice\n\n${active.track?.title ?? ''} — ${
          active.track?.artist ?? ''
        }\n\nPhrase: ${active.a}–${active.b} s. Target part: ${partLabel(
          active.target
        )}\n\nSelf-assessment: ${active.selfRating && RATING_LABELS[active.selfRating]}\n\n${
          active.memo
        }\n\nEvidence: ${active.evidenceSource}. Accuracy has not been assessed.\n`;
      await fs.promises.writeFile(result.filePath, data);
      return true;
    },
    exportScore: async (
      id: string,
      value: unknown,
      meter?: unknown,
      bpm?: unknown,
      format = 'musicxml'
    ) => {
      const archive = getStore().value;
      const session =
        archive.active.id === id ? archive.active : archive.history.find((item) => item.id === id);
      if (!session?.track) throw new Error('Practice phrase not found.');
      if (format !== 'mid' && format !== 'musicxml') throw new Error('Unsupported format.');
      if (meter !== undefined && !isScoreMeter(meter)) throw new Error('Invalid time signature.');
      if (bpm !== undefined && !isScoreBpm(bpm)) throw new Error('Invalid tempo.');
      const score = validateScore(value, MAX_SONG_SCORE_NOTES);
      if (!score.length) throw new Error('Generate or enter notes first.');
      const title = session.track.title.replace(/[/\\:]/g, '-');
      const output =
        format === 'mid'
          ? Buffer.from(scoreMidi(score, bpm ?? 100, meter ?? 4))
          : scoreMusicXml(score, meter ?? 4, session.track.title, bpm);
      const result = await dialog.showSaveDialog(window, {
        defaultPath: `${title} - EarLoop.${format}`,
        filters: [{ name: format === 'mid' ? 'MIDI' : 'MusicXML', extensions: [format] }],
      });
      if (result.canceled || !result.filePath) return false;
      await fs.promises.writeFile(result.filePath, output);
      return true;
    },
    deleteHistory: (id: string) => {
      const s = getStore();
      if (s.value.active.id === id) {
        if (recorder) throw new Error('Stop recording first.');
        s.value.active = newSession(randomUUID());
      }
      s.value.history = s.value.history.filter((h) => h.id !== id);
      save();
      return snapshot();
    },
  };
  Object.entries(methods).forEach(([name, fn]) => {
    const channel = `earloop:${name}`;
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, ...args) => {
      if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame)
        throw new Error('Unavailable outside the desktop app');
      if (['sync', 'load', 'position', 'playlists', 'tracks'].includes(name)) return fn(...args);
      revision += 1;
      operations += 1;
      try {
        return await fn(...args);
      } finally {
        operations -= 1;
      }
    });
  });
  window.on('close', () => {
    disconnect();
    music.stop().catch(() => {});
  });
}

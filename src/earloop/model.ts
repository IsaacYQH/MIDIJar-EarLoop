/* eslint no-bitwise: off -- MIDI status and SMF bytes require bit masks. */
import type { ScoreMeter, ScoreNote } from './score';

/** EarLoop records attempts, never a claimed transcription of the source song. */
export type Track = {
  id: string;
  title: string;
  artist: string;
  duration: number;
};
export type MusicState = { track: Track; position: number; state: string };
export type RawEvent = {
  time: number;
  message: [number, number, number];
  source: string;
};
export type Note = {
  id: string;
  pitch: number;
  velocity: number;
  channel: number;
  start: number;
  duration: number;
  source: string;
};
export type Take = {
  id: string;
  createdAt: string;
  events: RawEvent[];
  originalNotes: Note[];
  notes: Note[];
};
export type Step =
  | 'select'
  | 'listen'
  | 'recall'
  | 'explore'
  | 'record'
  | 'compare'
  | 'reflect'
  | 'complete';
// These keys are part of the existing practice archive format.
export const RATING_LABELS = {
  基本找到: 'Mostly Correct',
  还不确定: 'Not Sure',
  太难了: 'Too Difficult',
} as const;
export type Rating = '' | keyof typeof RATING_LABELS;

const PART_LABELS = new Map([
  ['主旋律', 'Lead Melody'],
  ['人声', 'Vocals'],
  ['低音', 'Bass'],
  ['其他', 'Other'],
]);
export const PRACTICE_PARTS = Array.from(PART_LABELS);
export const partLabel = (part: string): string => PART_LABELS.get(part) ?? part;

export type Session = {
  id: string;
  track: Track | null;
  a: number;
  b: number;
  step: Step;
  target: string;
  takes: Take[];
  score?: ScoreNote[];
  scoreMeter?: ScoreMeter;
  scoreBpm?: number;
  listened: boolean;
  recalled: boolean;
  compared: boolean;
  selfRating: Rating;
  memo: string;
  completedAt: string | null;
  nextReview: string | null;
  completionStatus: 'inProgress' | 'completed';
  evidenceSource: 'selfReported' | 'midiObserved';
  assessmentStatus: 'unassessed';
};
export type SongScore = {
  score: ScoreNote[];
  meter?: ScoreMeter;
  bpm?: number;
  takeIds: string[];
};

export type Archive = {
  version: 1;
  active: Session;
  history: Session[];
  trackTempos?: Record<string, number>;
  songScores?: Record<string, SongScore>;
};

/** Older archives stored a separate score on each practice phrase. */
export function getSongScore(archive: Archive, trackId: string): SongScore | undefined {
  const saved =
    archive.songScores && Object.prototype.hasOwnProperty.call(archive.songScores, trackId)
      ? archive.songScores[trackId]
      : undefined;
  if (saved) return saved;
  const phrases = new Map<string, Session>();
  [...archive.history, archive.active].forEach((session) => {
    if (session.track?.id !== trackId || session.score === undefined) return;
    const key = JSON.stringify([session.a, session.b, session.target]);
    phrases.set(key, session);
  });
  const ordered = [...phrases.values()]
    .filter((session) => session.score?.length)
    .sort((left, right) => left.a - right.a);
  if (!ordered.length) return undefined;
  return {
    score: ordered.flatMap((session) => session.score ?? []),
    meter: ordered[0].scoreMeter,
    bpm: ordered[0].scoreBpm,
    takeIds: ordered.flatMap((session) => session.takes.at(-1)?.id ?? []),
  };
}

export function trackTempo(archive: Archive, trackId: string): number | undefined {
  const remembered = archive.trackTempos?.[trackId];
  if (typeof remembered === 'number') return remembered;
  if (archive.active.track?.id === trackId && archive.active.scoreBpm !== undefined)
    return archive.active.scoreBpm;
  return archive.history.reduceRight<number | undefined>(
    (tempo, session) => tempo ?? (session.track?.id === trackId ? session.scoreBpm : undefined),
    undefined
  );
}

export const newSession = (id: string): Session => ({
  id,
  track: null,
  a: 0,
  b: 4,
  step: 'select',
  target: '主旋律',
  takes: [],
  listened: false,
  recalled: false,
  compared: false,
  selfRating: '',
  memo: '',
  completedAt: null,
  nextReview: null,
  completionStatus: 'inProgress',
  evidenceSource: 'selfReported',
  assessmentStatus: 'unassessed',
});
export function validRange(a: number, b: number, duration: number): boolean {
  return (
    [a, b, duration].every(Number.isFinite) && duration > 0 && a >= 0 && b > a && b <= duration
  );
}
export function complete(session: Session, manual: boolean, now = new Date()): Session {
  if (session.completedAt) return session;
  if (!session.track || !validRange(session.a, session.b, session.track.duration))
    throw new Error('Set a valid phrase range first.');
  if (!['基本找到', '还不确定', '太难了'].includes(session.selfRating))
    throw new Error('Choose a self-assessment rating.');
  const notes = session.takes.at(-1)?.notes ?? [];
  if (!manual && !(session.listened && session.recalled && session.compared && notes.length))
    throw new Error(
      'Listen to the phrase, find the notes, record a take, and compare the two recordings.'
    );
  const next = new Date(now);
  next.setDate(next.getDate() + (session.selfRating === '基本找到' ? 3 : 1));
  return {
    ...session,
    step: 'complete',
    completedAt: now.toISOString(),
    nextReview: next.toISOString(),
    completionStatus: 'completed',
    evidenceSource:
      !manual && notes.some((n) => n.source.startsWith('midi:')) ? 'midiObserved' : 'selfReported',
    assessmentStatus: 'unassessed',
  };
}
export function upsert(history: Session[], session: Session): Session[] {
  return [...history.filter((s) => s.id !== session.id), session];
}
export function localDay(date: string): string {
  const d = new Date(date);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}
export function noteName(pitch: number): string {
  return (
    ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'][pitch % 12] +
    (Math.floor(pitch / 12) - 1)
  );
}
/** Physical key lengths are separate from sustain CC64; all pedal events stay in raw JSON. */
export class Recorder {
  events: RawEvent[] = [];

  notes: Note[] = [];

  private held = new Map<string, RawEvent>();

  receive(event: RawEvent): void {
    const [status, pitch, velocity] = event.message;
    const kind = status & 0xf0;
    if (
      !Number.isFinite(event.time) ||
      event.time < 0 ||
      !event.message.every((v) => Number.isInteger(v) && v >= 0 && v < 256)
    )
      return;
    if (pitch > 127 || velocity > 127) return;
    if (![0x80, 0x90].includes(kind) && !(kind === 0xb0 && pitch === 64)) return;
    this.events.push(event);
    if (kind === 0xb0) return;
    const key = `${event.source}:${status & 15}:${pitch}`;
    this.close(key, event.time);
    if (kind === 0x90 && velocity > 0) this.held.set(key, event);
  }

  private close(key: string, time: number): void {
    const on = this.held.get(key);
    if (!on) return;
    this.held.delete(key);
    this.notes.push(this.toNote(on, time, `${this.notes.length}-${key}`));
  }

  private toNote(on: RawEvent, time: number, id: string): Note {
    return {
      id,
      pitch: on.message[1],
      velocity: on.message[2],
      channel: on.message[0] & 15,
      start: on.time,
      duration: Math.max(0, time - on.time),
      source: on.source,
    };
  }

  preview(time: number, limit: number): Note[] {
    const result = this.notes.slice(0, limit);
    this.held.forEach((on, key) => {
      if (result.length < limit) result.push(this.toNote(on, time, key));
    });
    return result;
  }

  finish(time: number, id: string): Take {
    Array.from(this.held.entries()).forEach(([key, on]) => {
      this.events.push({
        time,
        message: [0x80 | (on.message[0] & 15), on.message[1], 0],
        source: on.source,
      });
      this.close(key, time);
    });
    this.notes.sort((a, b) => a.start - b.start);
    return {
      id,
      createdAt: new Date().toISOString(),
      events: this.events.slice(),
      originalNotes: this.notes.map((n) => ({ ...n })),
      notes: this.notes.map((n) => ({ ...n })),
    };
  }
}
/** Encode already ordered events at 1000 ticks per quarter note. */
export function encodeMidi(
  events: { tick: number; message: RawEvent['message'] }[],
  bpm: number,
  endTick: number,
  meter?: ScoreMeter
): Uint8Array {
  const be = (n: number, size: number) =>
    Array.from({ length: size }, (_, i) => (n >>> ((size - i - 1) * 8)) & 255);
  const vlq = (value: number) => {
    let n = value;
    const out = [n & 127];
    n >>>= 7;
    while (n) {
      out.unshift((n & 127) | 128);
      n >>>= 7;
    }
    return out;
  };
  const track = [0, 255, 81, 3, ...be(Math.round(60000000 / bpm), 3)];
  if (meter) track.push(0, 255, 88, 4, meter, 2, 24, 8);
  let previous = 0;
  events.forEach(({ tick, message }) => {
    track.push(...vlq(tick - previous), ...message);
    previous = tick;
  });
  track.push(...vlq(endTick - previous), 255, 47, 0);
  return Uint8Array.from([
    77,
    84,
    104,
    100,
    ...be(6, 4),
    0,
    0,
    0,
    1,
    ...be(1000, 2),
    77,
    84,
    114,
    107,
    ...be(track.length, 4),
    ...track,
  ]);
}

/** SMF 0: 1000 ticks/quarter at 60 BPM; nearest-ms export only. JSON keeps original timing. */
export function midiFile(events: RawEvent[]): Uint8Array {
  const timed = events
    .filter(({ time }) => Number.isFinite(time) && time >= 0 && time <= 3600)
    .sort((a, b) => a.time - b.time)
    .map(({ time, message }) => ({ tick: Math.round(time * 1000), message }));
  return encodeMidi(timed, 60, timed.at(-1)?.tick ?? 0);
}

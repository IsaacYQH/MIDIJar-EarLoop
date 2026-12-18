import type { Note } from './model';

export const SCORE_DURATIONS = {
  '16': 'sixteenth note',
  '8': 'eighth note',
  '8d': 'dotted eighth note',
  q: 'quarter note',
  qd: 'dotted quarter note',
  h: 'half note',
  hd: 'dotted half note',
  w: 'whole note',
} as const;

export type ScoreDuration = keyof typeof SCORE_DURATIONS;
export type ScoreMeter = 2 | 3 | 4;
export type ScoreSubdivision = 4 | 8 | 16;
export type ScoreNote = {
  pitch: number | null;
  duration: ScoreDuration;
  tie?: true;
};
export const MIN_SCORE_PITCH = 48;
export const MAX_SCORE_PITCH = 84;
export const MAX_SCORE_NOTES = 128;
export const MAX_SONG_SCORE_NOTES = 8192;
export const SCORE_TICKS: Record<ScoreDuration, number> = {
  '16': 1,
  '8': 2,
  '8d': 3,
  q: 4,
  qd: 6,
  h: 8,
  hd: 12,
  w: 16,
};

export const ORDERED_DURATIONS: ScoreDuration[] = ['16', '8', '8d', 'q', 'qd', 'h', 'hd', 'w'];
const LONGEST_FIRST = [...ORDERED_DURATIONS].reverse();

export function cleanScoreTies(score: ScoreNote[]): ScoreNote[] {
  return score.map(({ pitch, duration, tie }, index) =>
    tie && pitch !== null && score[index + 1]?.pitch === pitch
      ? { pitch, duration, tie }
      : { pitch, duration }
  );
}

/** Keep only the chosen positions, preserving ties between originally adjacent notes. */
export function filterScoreNotes(
  score: ScoreNote[],
  keep: (index: number) => boolean
): ScoreNote[] {
  return score.flatMap((note, index) => {
    if (!keep(index)) return [];
    return note.tie && (index + 1 === score.length || !keep(index + 1))
      ? [{ pitch: note.pitch, duration: note.duration }]
      : [note];
  });
}

/** Replace a range of notes without joining ties across the edit boundaries. */
export function replaceScoreRange(
  score: ScoreNote[],
  start: number,
  end: number,
  replacement: ScoreNote[] = []
): ScoreNote[] {
  return [
    ...cleanScoreTies(score.slice(0, start)),
    ...cleanScoreTies(replacement),
    ...score.slice(end),
  ];
}

export function validateScore(value: unknown, limit = MAX_SCORE_NOTES): ScoreNote[] {
  if (!Array.isArray(value) || value.length > limit)
    throw new Error(`A score can contain up to ${limit} notes or rests.`);
  const notes = value.map((entry: unknown): ScoreNote => {
    const note = entry as ScoreNote | null;
    if (
      !note ||
      typeof note.duration !== 'string' ||
      !Object.prototype.hasOwnProperty.call(SCORE_DURATIONS, note.duration) ||
      (note.pitch !== null &&
        (!Number.isInteger(note.pitch) ||
          note.pitch < MIN_SCORE_PITCH ||
          note.pitch > MAX_SCORE_PITCH)) ||
      (note.tie !== undefined && note.tie !== true)
    )
      throw new Error('Invalid pitch or note value.');
    return note;
  });
  return cleanScoreTies(notes);
}

export function isScoreBpm(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 20 && value <= 300;
}

export function isScoreMeter(value: unknown): value is ScoreMeter {
  return value === 2 || value === 3 || value === 4;
}

/** Split a span at bar lines and use beat-aligned note values where possible. */
function spellSpan(pitch: ScoreNote['pitch'], start: number, end: number, meter: ScoreMeter) {
  const notes: ScoreNote[] = [];
  const bar = meter * 4;
  let cursor = start;
  while (cursor < end) {
    const offset = cursor;
    const remaining = Math.min(end - offset, bar - (offset % bar));
    const duration =
      LONGEST_FIRST.find((value) => {
        const ticks = SCORE_TICKS[value];
        const alignment = ticks % 2 === 0 ? Math.min(ticks, 4) : 1;
        return ticks <= remaining && offset % alignment === 0;
      }) ?? '16';
    cursor += SCORE_TICKS[duration];
    notes.push(
      pitch !== null && cursor < end ? { pitch, duration, tie: true } : { pitch, duration }
    );
  }
  return notes;
}

/** Give each displayed rest an edit position, keeping final padding virtual until used. */
export function scoreEditPositions(score: ScoreNote[], meter?: ScoreMeter) {
  if (!meter) return { written: score, positions: score };
  const bar = meter * 4;
  let cursor = 0;
  const written = score.flatMap((note) => {
    const start = cursor;
    cursor += SCORE_TICKS[note.duration];
    return note.pitch === null && cursor - start > bar - (start % bar)
      ? spellSpan(null, start, cursor, meter)
      : [note];
  });
  const padding = spellSpan(null, cursor, Math.ceil(cursor / bar) * bar, meter);
  return { written, positions: written.concat(padding) };
}

/** Consume only silence after the anchor. Never overwrite or move a later onset. */
export function pasteAfterRest(
  score: ScoreNote[],
  start: number,
  clipboard: ScoreNote[],
  meter: ScoreMeter
): ScoreNote[] | undefined {
  const ticks = (notes: ScoreNote[]) =>
    notes.reduce((sum, note) => sum + SCORE_TICKS[note.duration], 0);
  const offset = ticks(score.slice(0, start));
  const end = offset + ticks(clipboard);
  let cursor = offset;
  let next = start;
  while (cursor < end && next < score.length) {
    if (score[next].pitch !== null) return undefined;
    cursor += SCORE_TICKS[score[next].duration];
    next += 1;
  }
  return replaceScoreRange(score, start, next, [
    ...clipboard,
    ...spellSpan(null, end, cursor, meter),
  ]);
}

export function scoreMeasures(score: ScoreNote[], meter: ScoreMeter): ScoreNote[][] {
  const measures: ScoreNote[][] = [];
  const bar = meter * 4;
  let cursor = 0;
  let measure: ScoreNote[] = [];
  score.forEach((note) => {
    const end = cursor + SCORE_TICKS[note.duration];
    const segments =
      end - cursor > bar - (cursor % bar) ? spellSpan(note.pitch, cursor, end, meter) : [note];
    segments.forEach((segment, index) => {
      measure.push(note.tie && index === segments.length - 1 ? { ...segment, tie: true } : segment);
      cursor += SCORE_TICKS[segment.duration];
      if (cursor % bar === 0) {
        measures.push(measure);
        measure = [];
      }
    });
  });
  if (measure.length) {
    measures.push([...measure, ...spellSpan(null, cursor, cursor + bar - (cursor % bar), meter)]);
  }
  return measures;
}

/** Convert a single melody take. The first played note sets the beginning of the score. */
export function transcribeTake(
  notes: readonly Note[],
  bpm: number,
  meter: ScoreMeter,
  subdivision: ScoreSubdivision,
  mergeShortRests = false
): ScoreNote[] {
  if (!isScoreBpm(bpm)) throw new Error('Enter a tempo between 20 and 300 BPM.');
  if (!notes.length) throw new Error('This take has no notes to transcribe.');
  if (notes.length > MAX_SCORE_NOTES)
    throw new Error('This take is too long. Record it in shorter phrases.');
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const origin = sorted[0].start;
  const secondsPerTick = 60 / bpm / 4;
  const grid = 16 / subdivision;
  const at = (seconds: number) => Math.round((seconds - origin) / secondsPerTick / grid) * grid;
  // A coarse grid can place distinct notes in one slot. Use the next available
  // sixteenth-note position until the melody catches up with the selected grid.
  const starts: number[] = [];
  sorted.forEach((note, index) => {
    starts.push(Math.max(at(note.start), (starts[index - 1] ?? -1) + 1));
  });
  const score: ScoreNote[] = [];
  let cursor = 0;
  sorted.forEach((note, index) => {
    if (
      !Number.isFinite(note.start) ||
      !Number.isFinite(note.duration) ||
      note.duration < 0 ||
      note.pitch < MIN_SCORE_PITCH ||
      note.pitch > MAX_SCORE_PITCH
    )
      throw new Error('Record a single melody between C3 and C6.');
    const next = sorted[index + 1];
    const start = starts[index];
    const release = note.start + note.duration;
    const nextStart = starts[index + 1] ?? Infinity;
    if (
      next &&
      release > next.start &&
      (next.start - note.start < 0.035 || release - next.start > (60 / bpm) * 0.5)
    )
      throw new Error('Overlapping notes detected. Record the melody on its own.');
    const minimumTicks = start === at(note.start) ? grid : 1;
    const releaseTick = Math.min(nextStart, Math.max(start + minimumTicks, at(release)));
    // Keep longer pauses and the last note's release as played.
    const end = mergeShortRests && nextStart - releaseTick === 1 ? nextStart : releaseTick;
    if (!Number.isFinite(end) || end > MAX_SCORE_NOTES * meter * 4)
      throw new Error('This take is too long. Record it in shorter phrases.');
    score.push(
      ...spellSpan(null, cursor, start, meter),
      ...spellSpan(note.pitch, start, end, meter)
    );
    if (score.length > MAX_SCORE_NOTES)
      throw new Error('This take is too long. Record it in shorter phrases.');
    cursor = end;
  });
  return score;
}

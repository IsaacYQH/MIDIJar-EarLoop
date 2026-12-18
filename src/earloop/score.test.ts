import type { Note } from './model';
import {
  cleanScoreTies,
  filterScoreNotes,
  pasteAfterRest,
  scoreEditPositions,
  replaceScoreRange,
  scoreMeasures,
  transcribeTake,
  validateScore,
} from './score';
import type { ScoreNote } from './score';

function played(pitch: number, start: number, duration: number): Note {
  return {
    id: String(start),
    pitch,
    start,
    duration,
    channel: 0,
    velocity: 90,
    source: 'test',
  };
}

test('cuts and pastes notes and rests without tying newly adjacent notes together', () => {
  const first: ScoreNote = { pitch: 60, duration: 'q', tie: true };
  const eighth: ScoreNote = { pitch: 60, duration: '8' };
  const rest: ScoreNote = { pitch: null, duration: '16' };
  const original = [first, eighth, rest, first, eighth];
  const copied = cleanScoreTies(original.slice(1, 4));
  const cut = replaceScoreRange(original, 1, 4);
  expect(copied).toEqual([eighth, rest, { pitch: 60, duration: 'q' }]);
  expect(cut).toEqual([{ pitch: 60, duration: 'q' }, eighth]);
  expect(replaceScoreRange(cut, 1, 1, copied)).toEqual([
    { pitch: 60, duration: 'q' },
    ...copied,
    eighth,
  ]);
  expect(replaceScoreRange([], 0, 0, original.slice(0, 2))).toEqual([first, eighth]);
  expect(original[0]).toBe(first);
  expect(first.tie).toBe(true);
});

test('selects disjoint notes without tying across gaps in the selection', () => {
  const note: ScoreNote = { pitch: 60, duration: 'q' };
  const tied: ScoreNote = { ...note, tie: true };
  const score = [tied, tied, tied, tied, note];
  const selected = new Set([0, 3, 4]);
  expect(filterScoreNotes(score, (index) => selected.has(index))).toEqual([note, tied, note]);
  expect(filterScoreNotes(score, (index) => !selected.has(index))).toEqual([tied, note]);
});

test('quantizes a melody from its first onset and writes a real rest between notes', () => {
  const take = [played(60, 0.73, 0.47), played(62, 1.49, 0.25)];
  expect(transcribeTake(take, 120, 4, 16)).toEqual([
    { pitch: 60, duration: 'q' },
    { pitch: null, duration: '8' },
    { pitch: 62, duration: '8' },
  ]);
  expect(take[0]).toMatchObject({ start: 0.73, duration: 0.47 });
});

test('ties sustained notes across bar lines and pads only the displayed last measure', () => {
  const score = transcribeTake([played(60, 0.5, 1.76)], 120, 3, 16);
  expect(score).toEqual([
    { pitch: 60, duration: 'hd', tie: true },
    { pitch: 60, duration: '8' },
  ]);
  const measures = scoreMeasures(score, 3);
  expect(measures).toHaveLength(2);
  expect(measures[0]).toEqual([score[0]]);
  expect(measures[1][0]).toEqual(score[1]);
  expect(measures[1].slice(1).every((note) => note.pitch === null)).toBe(true);
  expect(validateScore(score)).toEqual(score);
});

test('rejects chords and out-of-range pitches', () => {
  expect(() => transcribeTake([played(60, 0, 0.2), played(64, 0.01, 0.2)], 120, 4, 16)).toThrow(
    'Overlapping notes'
  );
  expect(() => transcribeTake([played(87, 0, 0.3)], 120, 4, 16)).toThrow('C3 and C6');
});

test.each([4, 8, 16] as const)(
  'keeps closely spaced pitches in order on a 1/%i grid and returns to the grid afterward',
  (subdivision) => {
    const take = [
      played(60, 0, 0.045),
      played(62, 0.05, 0.03),
      played(64, 0.09, 0.03),
      played(67, 60 / 63, 0.24),
    ];
    const result = transcribeTake(take, 63, 4, subdivision);
    expect(result.slice(0, 2)).toEqual([
      { pitch: 60, duration: '16' },
      { pitch: 62, duration: '16' },
    ]);
    expect(result.filter(({ pitch }) => pitch !== null).map(({ pitch }) => pitch)).toEqual([
      60, 62, 64, 67,
    ]);
    expect(result[3]).toEqual({ pitch: null, duration: '16' });
    expect(take[1]).toMatchObject({ start: 0.05, duration: 0.03 });
  }
);

test('uses the specified BPM and quarter-note grid for both onsets and releases', () => {
  const take = [played(60, 0.05, 0.38), played(62, 0.62, 0.52), played(64, 1.24, 0.64)];
  expect(transcribeTake(take, 100, 4, 4)).toEqual([
    { pitch: 60, duration: 'q' },
    { pitch: 62, duration: 'q' },
    { pitch: 64, duration: 'q' },
  ]);
  expect(transcribeTake(take, 120, 4, 4)).not.toEqual(transcribeTake(take, 100, 4, 4));
});

test('can remove one sixteenth rest while keeping longer pauses and original timing', () => {
  const first = played(60, 0, 0.375);
  const take = [first, played(62, 0.5, 0.25), played(64, 1, 0.25)];
  expect(transcribeTake(take, 120, 4, 16)).toContainEqual({
    pitch: null,
    duration: '16',
  });
  expect(transcribeTake(take, 120, 4, 16, true)).toEqual([
    { pitch: 60, duration: 'q' },
    { pitch: 62, duration: '8' },
    { pitch: null, duration: '8' },
    { pitch: 64, duration: '8' },
  ]);
  expect(first.duration).toBe(0.375);
});

test('can anchor a paste after the final displayed rest without saving unused padding', () => {
  const note: ScoreNote = { pitch: 60, duration: '8' };
  const { written, positions } = scoreEditPositions([note], 4);
  expect(written).toEqual([note]);
  expect(positions).toEqual(scoreMeasures(written, 4).flat());
  expect(pasteAfterRest(positions, positions.length, [note], 4)).toEqual([...positions, note]);
  expect(pasteAfterRest(positions.slice(0, 2), 2, [note], 4)).toEqual([note, positions[1], note]);
});

test('pasting after a rest keeps later onsets fixed or refuses a collision', () => {
  const rest: ScoreNote = { pitch: null, duration: 'q' };
  const note: ScoreNote = { pitch: 62, duration: '8' };
  const score = [rest, rest, note];
  expect(pasteAfterRest(score, 1, [note], 4)).toEqual([
    rest,
    note,
    { pitch: null, duration: '8' },
    note,
  ]);
  expect(pasteAfterRest(score, 1, [note, note], 4)).toEqual([rest, note, note, note]);
  expect(pasteAfterRest(score, 1, [note, note, note], 4)).toBeUndefined();
  expect(pasteAfterRest(score, 2, [note], 4)).toBeUndefined();
});

test('a rest crossing a bar has separate selectable parts', () => {
  const note: ScoreNote = { pitch: 62, duration: 'hd' };
  const { written } = scoreEditPositions([note, { pitch: null, duration: 'h' }], 4);
  expect(written).toEqual([note, { pitch: null, duration: 'q' }, { pitch: null, duration: 'q' }]);
});

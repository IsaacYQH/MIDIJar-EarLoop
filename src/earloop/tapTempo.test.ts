import { estimateTapBpm, recordTempoTap } from './tapTempo';

const sequence = (times: number[]) => times.reduce(recordTempoTap, []);

test('fills in a tempo after two taps and ignores an isolated late tap in the median', () => {
  expect(estimateTapBpm(sequence([100]))).toBeUndefined();
  expect(estimateTapBpm(sequence([100, 600]))).toBe(120);
  expect(estimateTapBpm(sequence([100, 600, 1100, 2100, 2600, 3100]))).toBe(120);
});

test('ignores double clicks and starts a new measurement after a pause', () => {
  expect(sequence([0, 42, 500])).toEqual([0, 500]);
  expect(sequence([0, 500, 4000])).toEqual([4000]);
  expect(estimateTapBpm(sequence([0, 500, 4000, 4750]))).toBe(80);
});

test('uses recent taps so a new pulse can replace the previous estimate', () => {
  const taps = sequence([0, 500, 1000, 1500, 2300, 3100, 3900, 4700, 5500, 6300, 7100, 7900]);
  expect(taps).toHaveLength(8);
  expect(estimateTapBpm(taps)).toBe(75);
});

// The tap range matches the score editor's 20–300 BPM range.
const MIN_INTERVAL = 200;
const MAX_INTERVAL = 3000;
const MAX_TAPS = 8;

export function recordTempoTap(taps: number[], now: number): number[] {
  const last = taps.at(-1);
  if (last === undefined || now - last > MAX_INTERVAL) return [now];
  if (now - last < MIN_INTERVAL) return taps;
  return [...taps.slice(1 - MAX_TAPS), now];
}

export function estimateTapBpm(taps: number[]): number | undefined {
  if (taps.length < 2) return undefined;

  const intervals = taps
    .slice(1)
    .map((tap, index) => tap - taps[index])
    .sort((a, b) => a - b);
  const middle = (intervals.length - 1) / 2;
  const median = (intervals[Math.floor(middle)] + intervals[Math.ceil(middle)]) / 2;
  return Math.round(60000 / median);
}

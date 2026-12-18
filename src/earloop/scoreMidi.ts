import { encodeMidi, RawEvent } from './model';
import { SCORE_TICKS, ScoreMeter, ScoreNote } from './score';

export default function scoreMidi(score: ScoreNote[], bpm: number, meter: ScoreMeter): Uint8Array {
  const events: { tick: number; message: RawEvent['message'] }[] = [];
  let tick = 0;
  let tied = false;
  score.forEach(({ pitch, duration, tie }) => {
    if (pitch !== null && !tied) events.push({ tick, message: [0x90, pitch, 90] });
    tick += SCORE_TICKS[duration] * 250;
    if (pitch !== null && !tie) events.push({ tick, message: [0x80, pitch, 0] });
    tied = !!tie;
  });
  return encodeMidi(events, bpm, tick, meter);
}

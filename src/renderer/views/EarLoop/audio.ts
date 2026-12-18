/* eslint no-bitwise: off -- MIDI status and SMF bytes require bit masks. */
import { RawEvent, Take } from '../../../earloop/model';

/** Local basic tone only; nothing is sent back into MIDI Jar's input or routing graph. */
export class AttemptAudio {
  private context: AudioContext | null = null;

  private voices = new Map<
    string,
    {
      oscillator: OscillatorNode;
      gain: GainNode;
      held: boolean;
      channel: number;
    }
  >();

  private pedals = new Set<number>();

  private all = new Set<OscillatorNode>();

  private timer: ReturnType<typeof setTimeout> | null = null;

  private pending: (() => void) | null = null;

  get running(): boolean {
    return this.context?.state === 'running';
  }

  async ready(): Promise<void> {
    if (!this.context || this.context.state === 'closed') this.context = new AudioContext();
    if (!this.running) await this.context.resume();
  }

  message(event: RawEvent, at?: number): void {
    if (!this.context) return;
    const ctx = this.context;
    const t = at ?? ctx.currentTime;
    const [status, pitch, velocity] = event.message;
    const channel = status & 15;
    const kind = status & 240;
    const key = `${channel}:${pitch}`;
    if (kind === 0xb0) {
      if (pitch === 64) {
        if (velocity >= 64) this.pedals.add(channel);
        else {
          this.pedals.delete(channel);
          Array.from(this.voices.entries()).forEach(([k, v]) => {
            if (v.channel === channel && !v.held) this.release(k, t);
          });
        }
      }
      if ([120, 123].includes(pitch)) this.stop();
      return;
    }
    if (kind === 0x90 && velocity > 0) {
      this.release(key, t);
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = 'triangle';
      oscillator.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime((velocity / 127) * 0.12, t + 0.005);
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.start(t);
      this.all.add(oscillator);
      oscillator.onended = () => {
        this.all.delete(oscillator);
        oscillator.disconnect();
        gain.disconnect();
      };
      this.voices.set(key, { oscillator, gain, held: true, channel });
    } else if (kind === 0x80 || (kind === 0x90 && velocity === 0)) {
      const voice = this.voices.get(key);
      if (voice) {
        voice.held = false;
        if (!this.pedals.has(channel)) this.release(key, t);
      }
    }
  }

  private release(key: string, t: number): void {
    const v = this.voices.get(key);
    if (!v) return;
    v.gain.gain.setTargetAtTime(0, t, 0.015);
    v.oscillator.stop(t + 0.09);
    this.voices.delete(key);
  }

  async play(take: Take, original = false): Promise<void> {
    this.stop();
    await this.ready();
    const events: RawEvent[] = original
      ? take.events
      : [
          ...take.notes.flatMap((n) => [
            {
              time: n.start,
              message: [0x90 | n.channel, n.pitch, n.velocity] as [number, number, number],
              source: 'playback',
            },
            {
              time: n.start + n.duration,
              message: [0x80 | n.channel, n.pitch, 0] as [number, number, number],
              source: 'playback',
            },
          ]),
          ...take.events.filter((e) => (e.message[0] & 240) === 0xb0 && e.message[1] === 64),
        ];
    const offset = this.context!.currentTime + 0.04;
    events.sort((a, b) => a.time - b.time).forEach((e) => this.message(e, offset + e.time));
    const length = Math.max(0, ...events.map((e) => e.time));
    return new Promise((resolve, reject) => {
      this.pending = () => reject(new Error('Playback canceled.'));
      this.timer = setTimeout(
        () => {
          this.pending = null;
          this.stop();
          resolve();
        },
        (length + 0.25) * 1000
      );
    });
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pending?.();
    this.pending = null;
    this.all.forEach((o) => {
      try {
        o.stop();
      } catch {
        /* already ended */
      }
    });
    this.all.clear();
    this.voices.clear();
    this.pedals.clear();
  }

  close(): void {
    this.stop();
    this.context?.close();
    this.context = null;
  }
}

import React from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { RawEvent } from '../../../earloop/model';
import EarLoop from './EarLoop';

jest.mock('../../contexts/MidiRouting', () => ({ useMidiRouting: () => ({ inputs: [] }) }));
jest.mock('../../contexts/Settings', () => ({ useSettings: () => ({ settings: {} }) }));
jest.mock('../../contexts/MidiMessageManager', () => () => null);
jest.mock('../ChordDisplay/ChordDisplayModule', () => () => null);
jest.mock('renderer/components', () => ({ Icon: () => null }));
jest.mock('./PhraseScore', () => () => null);
jest.mock('./ScorePreview', () => () => null);

test('the first MIDI note sounds without toggling the synth, including after reopening', () => {
  const original = { earloop: window.earloop, AudioContext: window.AudioContext };
  const start = jest.fn();
  const resume = jest.fn();
  const close = jest.fn();
  let receive!: (event: RawEvent) => void;
  const context = {
    state: 'running',
    currentTime: 0,
    resume,
    close,
    createOscillator: () => ({ frequency: {}, connect: jest.fn(), start, stop: jest.fn() }),
    createGain: () => ({
      gain: {
        setTargetAtTime: jest.fn(),
        setValueAtTime: jest.fn(),
        linearRampToValueAtTime: jest.fn(),
      },
      connect: jest.fn(),
    }),
  };
  const subscribe = () => jest.fn();
  Object.assign(window, {
    AudioContext: jest.fn(() => context),
    earloop: {
      load: () => new Promise(() => {}),
      onMIDI: (listener: typeof receive) => {
        receive = listener;
        return jest.fn();
      },
      onChanged: subscribe,
      onReset: subscribe,
      stop: async () => {},
      device: async () => {},
    },
  });
  const note: RawEvent = { time: 0, message: [144, 69, 100], source: 'test' };
  try {
    for (let i = 1; i <= 2; i += 1) {
      context.state = 'running';
      const view = render(
        <MemoryRouter>
          <EarLoop />
        </MemoryRouter>
      );
      expect(window.AudioContext).toHaveBeenCalledTimes(i);
      receive(note);
      expect(start).toHaveBeenCalledTimes(i * 2 - 1);
      context.state = 'suspended';
      receive(note);
      expect(resume).toHaveBeenCalledTimes(i);
      expect(start).toHaveBeenCalledTimes(i * 2);
      view.unmount();
      window.dispatchEvent(new Event('focus'));
      expect(close).toHaveBeenCalledTimes(i);
      expect(window.AudioContext).toHaveBeenCalledTimes(i);
    }
  } finally {
    Object.assign(window, original);
  }
});

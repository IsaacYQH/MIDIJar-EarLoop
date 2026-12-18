import scoreMidi from './scoreMidi';

test('exports one MIDI track with tempo, meter, ties and rests', () => {
  const midi = scoreMidi(
    [
      { pitch: 60, duration: 'q', tie: true },
      { pitch: 60, duration: 'q' },
      { pitch: null, duration: '8' },
      { pitch: 62, duration: 'q' },
      { pitch: null, duration: '16' },
    ],
    120,
    3
  );
  expect(Array.from(midi.slice(22))).toEqual([
    0, 255, 81, 3, 7, 161, 32, 0, 255, 88, 4, 3, 2, 24, 8, 0, 144, 60, 90, 143, 80, 128, 60, 0, 131,
    116, 144, 62, 90, 135, 104, 128, 62, 0, 129, 122, 255, 47, 0,
  ]);
});

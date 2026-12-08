import { Recorder } from './model';
import { scoreMusicXml } from './musicxml';
import { transcribeTake } from './score';

test('note-on appears before key release, and release updates the duration', () => {
  const recorder = new Recorder();
  recorder.receive({ time: 2, message: [0x90, 60, 90], source: 'test' });
  expect(transcribeTake(recorder.preview(2, 129), 120, 4, 16)).toEqual([
    { pitch: 60, duration: '16' },
  ]);

  recorder.receive({ time: 2.49, message: [0x90, 60, 0], source: 'test' });
  const live = transcribeTake(recorder.preview(2.49, 129), 120, 4, 16);
  const take = recorder.finish(2.5, 'fixture');
  expect(live).toEqual([{ pitch: 60, duration: 'q' }]);
  expect(transcribeTake(take.notes, 120, 4, 16)).toEqual(live);
  expect(take.events).toHaveLength(2);
});

test('exports well-formed MusicXML with pitches, measures, tempo, rests and ties', () => {
  const xml = scoreMusicXml(
    [
      { pitch: 61, duration: 'w', tie: true },
      { pitch: 61, duration: '8' },
    ],
    4,
    'R&B <Live>',
    96
  );
  const score = new DOMParser().parseFromString(xml, 'application/xml');
  expect(score.querySelector('parsererror')).toBeNull();
  expect(score.querySelector('work-title')?.textContent).toBe('R&B <Live>');
  expect(score.querySelectorAll('measure')).toHaveLength(2);
  expect(score.querySelector('pitch alter')?.textContent).toBe('1');
  expect(score.querySelector('sound')?.getAttribute('tempo')).toBe('96');
  expect(score.querySelector('measure[number="1"] tie')?.getAttribute('type')).toBe('start');
  expect(score.querySelector('measure[number="2"] tied')?.getAttribute('type')).toBe('stop');
  expect(score.querySelector('measure[number="2"] rest')).toBeTruthy();
});

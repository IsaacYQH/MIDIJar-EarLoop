import fs from 'fs';
import os from 'os';
import path from 'path';
import { followMusic } from '../../earloop/followMusic';
import { newSession, trackTempo } from '../../earloop/model';
import { PracticeStore } from './store';

const song = { id: 'first', title: 'First Track', artist: '', duration: 60 };
const nextSong = { ...song, id: 'second' };

test('remembers tempo for a song across new phrases, track switches and reopening', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'earloop-tempo-'));
  try {
    const store = new PracticeStore(directory);
    store.value.active = { ...newSession('practice-a'), track: song, scoreBpm: 80 };
    expect(store.rememberTrackTempo(song.id, 63)).toBe(true);
    expect(store.rememberTrackTempo(song.id, 63)).toBe(false);
    expect(() => store.rememberTrackTempo(song.id, 0)).toThrow('20 and 300 BPM');

    store.value.active = newSession('blank');
    store.value = followMusic(store.value, { track: song, position: 3, state: 'playing' }, 'same');
    expect(trackTempo(store.value, song.id)).toBe(63);

    store.value = followMusic(
      store.value,
      { track: nextSong, position: 0, state: 'playing' },
      'next'
    );
    expect(trackTempo(store.value, nextSong.id)).toBeUndefined();
    store.save();

    const reopened = new PracticeStore(directory);
    expect(trackTempo(reopened.value, song.id)).toBe(63);
    expect(trackTempo(reopened.value, nextSong.id)).toBeUndefined();
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('uses the latest existing score tempo for old archives without song tempos', () => {
  const active = { ...newSession('new-phrase'), track: song };
  const history = [
    { ...newSession('older'), track: song, scoreBpm: 80 },
    { ...newSession('latest'), track: song, scoreBpm: 63 },
    { ...newSession('another-track'), track: nextSong, scoreBpm: 110 },
  ];
  expect(trackTempo({ version: 1, active, history }, song.id)).toBe(63);
});

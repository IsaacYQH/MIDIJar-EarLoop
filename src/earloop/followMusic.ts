import { Archive, MusicState, newSession, upsert } from './model';

/** Switch songs without attaching an old attempt to the new song. */
export function followMusic(archive: Archive, state: MusicState, id: string): Archive {
  if (archive.active.track?.id === state.track.id) return archive;
  if (!state.track.id || !Number.isFinite(state.track.duration) || state.track.duration <= 0)
    throw new Error('Track duration is unavailable. Choose a playable track in Music.');
  const position = Number.isFinite(state.position) ? Math.round(state.position * 10) / 10 : 0;
  const b = Math.min(state.track.duration, Math.max(4, position + 4));
  const a = Math.max(0, Math.min(position, b - 1));
  return {
    ...archive,
    history: archive.active.track ? upsert(archive.history, archive.active) : archive.history,
    active: { ...newSession(id), track: state.track, a, b },
  };
}

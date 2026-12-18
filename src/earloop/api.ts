import type { Archive, MusicState, Note, RawEvent, Session, Track } from './model';
import type { ScoreMeter, ScoreNote } from './score';

export type Snapshot = Archive & { recording: boolean; device: string; notice: string };

export type LiveScore = { sessionId: string; notes: Note[] };
export type EarLoopMidiEvent = RawEvent & { liveScore?: LiveScore };

export interface EarLoopAPI {
  load(): Promise<Snapshot>;
  connect(): Promise<MusicState>;
  sync(): Promise<Snapshot>;
  position(): Promise<MusicState>;
  playlists(): Promise<{ id: string; title: string }[]>;
  tracks(id: string): Promise<Track[]>;
  choose(id: string): Promise<MusicState>;
  phrase(): Promise<Snapshot>;
  stop(): Promise<Snapshot>;
  device(name: string): Promise<Snapshot>;
  record(): Promise<Snapshot>;
  restartTake(): Promise<Snapshot>;
  finishTake(): Promise<Snapshot>;
  patch(patch: Partial<Session>): Promise<Snapshot>;
  rememberTrackTempo(trackId: string, bpm: number): Promise<void>;
  saveScore(
    sessionId: string,
    score: ScoreNote[],
    meter?: ScoreMeter,
    bpm?: number,
    takeId?: string
  ): Promise<Snapshot>;
  editNote(id: string, pitch: number | null): Promise<Snapshot>;
  restoreTake(): Promise<Snapshot>;
  complete(manual: boolean): Promise<Snapshot>;
  fresh(): Promise<Snapshot>;
  resume(id: string): Promise<Snapshot>;
  export(format: 'json' | 'mid' | 'md'): Promise<boolean>;
  exportScore(
    id: string,
    score: ScoreNote[],
    meter?: ScoreMeter,
    bpm?: number,
    format?: 'musicxml' | 'mid'
  ): Promise<boolean>;
  deleteHistory(id: string): Promise<Snapshot>;
  onChanged(callback: (snapshot: Snapshot) => void): () => void;
  onMIDI(callback: (event: EarLoopMidiEvent) => void): () => void;
  onReset(callback: () => void): () => void;
}

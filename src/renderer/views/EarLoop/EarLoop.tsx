/* eslint no-nested-ternary: off -- Each branch renders one mutually exclusive practice screen. */
/* eslint jsx-a11y/label-has-associated-control: ["error", {"assert":"nesting", "depth":3}] */
/* eslint no-bitwise: off -- MIDI status and SMF bytes require bit masks. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Card, CardContent, CardHeader, FormField, Input } from '@la-jarre-a-son/ui';
import { Icon } from 'renderer/components';
import { LiveScore, Snapshot } from '../../../earloop/api';
import {
  getSongScore,
  MusicState,
  noteName,
  partLabel,
  PRACTICE_PARTS,
  RATING_LABELS,
  Track,
  trackTempo,
  validRange,
} from '../../../earloop/model';
import type { ScoreNote } from '../../../earloop/score';
import { useMidiRouting } from '../../contexts/MidiRouting';
import { useSettings } from '../../contexts/Settings';
import MidiMessageManagerProvider from '../../contexts/MidiMessageManager';
import ChordDisplayModule from '../ChordDisplay/ChordDisplayModule';
import { AttemptAudio } from './audio';
import './EarLoop.scss';
import { feedback } from './feedback';
import PhraseScore from './PhraseScore';
import ScorePreview from './ScorePreview';

const api = () => window.earloop;

export default function EarLoop(): JSX.Element {
  const navigate = useNavigate();
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [syncError, setSyncError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const operation = useRef(0);
  const [connected, setConnected] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [finding, setFinding] = useState(false);
  const counting = useRef(false);
  const [a, setA] = useState('0');
  const [b, setB] = useState('4');
  const [memo, setMemo] = useState('');
  const [monitor, setMonitor] = useState(true);
  const monitoring = useRef(monitor);
  const [displayGeneration, setDisplayGeneration] = useState(0);
  const [showDisplay, setShowDisplay] = useState(false);
  const [showNames, setShowNames] = useState(true);
  const [playlists, setPlaylists] = useState<{ id: string; title: string }[]>([]);
  const [playlist, setPlaylist] = useState('');
  const cache = useRef(new Map<string, Track[]>());
  const [audition, setAudition] = useState<'reference' | 'take' | null>(null);
  const [progress, setProgress] = useState({ reference: 0, take: 0 });
  const heard = useRef({ reference: false, take: false });
  const [count, setCount] = useState(0);
  const [playOriginal, setPlayOriginal] = useState(false);
  const [liveScore, setLiveScore] = useState<LiveScore>();
  const [scoreClipboard, setScoreClipboard] = useState<ScoreNote[]>([]);
  const [automaticTakeId, setAutomaticTakeId] = useState<string>();
  const [scorePane, setScorePane] = useState<HTMLElement | null>(null);
  const [selectedHistory, setSelectedHistory] = useState('');
  const [deletePending, setDeletePending] = useState(false);
  const { inputs } = useMidiRouting();
  const { settings } = useSettings();
  const live = useRef(new AttemptAudio());
  const playback = useRef(new AttemptAudio());
  const current = useRef<Snapshot | null>(null);
  const apply = (next: Snapshot) => {
    const previous = current.current;
    if (next.recording && !previous?.recording) {
      setLiveScore(undefined);
      setAutomaticTakeId(undefined);
    }
    if (previous?.recording && !next.recording) {
      const lastTake = next.active.takes.at(-1);
      if (
        next.active.id === previous.active.id &&
        lastTake?.id !== previous.active.takes.at(-1)?.id
      )
        setAutomaticTakeId(lastTake?.id);
      setLiveScore(undefined);
    }
    current.current = next;
    setData(next);
  };
  const run = async (fn: () => Promise<unknown>) => {
    if (busyRef.current) return;
    operation.current += 1;
    const token = operation.current;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      if (token === operation.current) {
        setStatus('');
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (token === operation.current) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  };
  useEffect(() => {
    let alive = true;
    const liveAudio = live.current;
    const playbackAudio = playback.current;
    // Start before subscribing so the first MIDI event already has an audio graph.
    // A suspended context may need a user gesture after launch or sleep.
    const wakeSynth = () => {
      if (!monitoring.current || liveAudio.running) return;
      liveAudio.ready().catch((e) => {
        if (alive && monitoring.current) setError(`Built-in synth: ${String(e)}`);
      });
    };
    wakeSynth();
    window.addEventListener('pointerdown', wakeSynth);
    window.addEventListener('keydown', wakeSynth);
    window.addEventListener('focus', wakeSynth);
    api()
      .load()
      .then(async (next) => {
        if (!alive) return;
        apply(next);
        if (next.active.track && !next.active.track.id.startsWith('manual:')) {
          await api().connect();
          if (alive) setConnected(true);
        }
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    const off = api().onChanged((next) => {
      if (alive) apply(next);
    });
    const midi = api().onMIDI((event) => {
      if (counting.current && (event.message[0] & 240) === 0x90 && event.message[2] > 0)
        setCount((n) => n + 1);
      if (monitoring.current) {
        if ((event.message[0] & 240) === 0x90 && event.message[2] > 0) wakeSynth();
        liveAudio.message(event);
      }
      if (event.liveScore?.sessionId === current.current?.active.id && current.current?.recording)
        setLiveScore(event.liveScore);
    });
    const reset = api().onReset(() => {
      liveAudio.stop();
      playbackAudio.stop();
      setLiveScore(undefined);
      setDisplayGeneration((n) => n + 1);
    });
    return () => {
      alive = false;
      window.removeEventListener('pointerdown', wakeSynth);
      window.removeEventListener('keydown', wakeSynth);
      window.removeEventListener('focus', wakeSynth);
      off();
      midi();
      reset();
      operation.current += 1;
      liveAudio.close();
      playbackAudio.close();
      api()
        .stop()
        .catch(() => {});
      api()
        .device('')
        .catch(() => {});
    };
  }, []);
  useEffect(() => {
    if (!connected) return undefined;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const token = operation.current;
      if (!busyRef.current && !current.current?.recording) {
        try {
          const previousId = current.current?.active.id;
          const next = await api().sync();
          if (alive && token === operation.current) {
            const changed = previousId !== next.active.id;
            apply(next);
            setSyncError('');
            if (changed) {
              setAdjusting(false);
              setFinding(false);
              setError('');
              setStatus('Synced with Music.');
            }
          }
        } catch (e) {
          if (alive && token === operation.current)
            setSyncError(e instanceof Error ? e.message : String(e));
        }
      }
      if (alive) timer = setTimeout(poll, 1500);
    };
    poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [connected]);
  const activeId = data?.active.id;
  const savedA = data?.active.a;
  const savedB = data?.active.b;
  const savedMemo = data?.active.memo;
  useEffect(() => {
    if (savedA !== undefined) setA(String(Math.floor(savedA * 1000) / 1000));
    if (savedB !== undefined) setB(String(Math.floor(savedB * 1000) / 1000));
  }, [activeId, savedA, savedB]);
  useEffect(() => {
    setMemo(savedMemo ?? '');
  }, [activeId, savedMemo]);
  const s = data?.active;
  const historySession = data?.history.find((session) => session.id === selectedHistory);
  const take = s?.takes.at(-1);
  const scoreSession = !data?.recording && historySession?.track ? historySession : s;
  const scoreTrack = scoreSession?.track;
  const scoreTrackId = scoreTrack?.id;
  const songScore = useMemo(
    () => (data && scoreTrackId ? getSongScore(data, scoreTrackId) : undefined),
    [data, scoreTrackId]
  );
  const automatic = connected && !s?.track?.id.startsWith('manual:');
  const immutable = busy || !!data?.recording || !!s?.completedAt;
  const acceptTrack = async (state: MusicState) => {
    const previous = current.current?.active;
    if (previous?.track?.id === state.track.id) {
      setStatus(`Connected to ${state.track.title}`);
      return;
    }
    apply(await api().sync());
    setAdjusting(false);
    setStatus('Synced with Music.');
  };
  const saveRange = async () => {
    apply(await api().patch({ a: Number(a), b: Number(b) }));
  };
  const stop = async () => {
    operation.current += 1;
    busyRef.current = false;
    setBusy(false);
    playback.current.stop();
    live.current.stop();
    setAudition(null);
    try {
      apply(await api().stop());
      setStatus('Paused.');
    } catch (e) {
      setError(String(e));
    }
  };
  const takeDuration = take
    ? Math.max(
        0,
        ...take.notes.map((n) => n.start + n.duration),
        ...take.events.map((e) => e.time)
      ) + 0.25
    : 0;
  const comparisonKey = JSON.stringify([
    activeId,
    savedA,
    savedB,
    take?.id,
    take?.notes,
    playOriginal,
  ]);
  useEffect(() => {
    heard.current = { reference: false, take: false };
    setProgress({ reference: 0, take: 0 });
  }, [comparisonKey]);
  useEffect(() => {
    if (!audition) return undefined;
    let alive = true;
    let pending = false;
    const startedAt = performance.now();
    const timer = setInterval(async () => {
      if (pending) return;
      pending = true;
      try {
        if (audition === 'reference') {
          const state = await api().position();
          if (alive && state.track.id === current.current?.active.track?.id)
            setProgress((p) => ({
              ...p,
              reference: Math.max(
                0,
                Math.min(state.position - (savedA ?? 0), (savedB ?? 0) - (savedA ?? 0))
              ),
            }));
        } else if (alive)
          setProgress((p) => ({
            ...p,
            take: Math.min((performance.now() - startedAt) / 1000, takeDuration),
          }));
      } catch {
        /* Playback itself reports failures; progress sampling is best effort. */
      } finally {
        pending = false;
      }
    }, 200);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [audition, savedA, savedB, takeDuration]);
  const compare = async (kind?: 'reference' | 'take'): Promise<void> => {
    if (!take) return;
    if (!kind) {
      const token = operation.current;
      await compare('reference');
      if (token === operation.current) await compare('take');
      return;
    }
    const token = operation.current;
    monitoring.current = false;
    live.current.stop();
    setAudition(kind);
    setProgress((p) => ({ ...p, [kind]: 0 }));
    try {
      if (kind === 'reference') {
        await api().connect();
        await api().phrase();
      } else await playback.current.play(take, playOriginal);
      if (token !== operation.current) return;
      heard.current[kind] = true;
      setProgress((p) => ({
        ...p,
        [kind]: kind === 'reference' ? s!.b - s!.a : takeDuration,
      }));
      if (heard.current.reference && heard.current.take && !s?.compared && !s?.completedAt)
        apply(await api().patch({ compared: true }));
      setStatus('Both recordings are ready for comparison.');
    } finally {
      if (token === operation.current) setAudition(null);
      monitoring.current = monitor;
    }
  };
  const phase = s?.completedAt
    ? 4
    : adjusting || !s?.listened || !s?.recalled
    ? 1
    : !take || data?.recording || finding
    ? 3
    : 4;
  useEffect(() => {
    counting.current = phase === 3;
    setCount(0);
  }, [phase, activeId]);
  if (!data || !s)
    return (
      <div className="earloop">
        <h1>EarLoop</h1>
        <p>{error || 'Loading practice history…'}</p>
      </div>
    );
  const rangeOK = !!s.track && validRange(Number(a), Number(b), s.track.duration);
  const connect = () =>
    run(async () => {
      const state = await api().connect();
      setConnected(true);
      await acceptTrack(state);
    });
  const record = () =>
    run(async () => {
      if (data.recording) {
        apply(await api().finishTake());
        setFinding(false);
        live.current.stop();
      } else {
        await saveRange();
        setCount(0);
        setSelectedHistory('');
        apply(await api().record());
      }
    });
  const players = take ? (
    <div className="el-players">
      {(['reference', 'take'] as const).map((kind) => {
        const title = kind === 'reference' ? 'Reference' : 'My Take';
        const duration = kind === 'reference' ? s.b - s.a : takeDuration;
        return (
          <Card
            as="section"
            outlined
            elevation={2}
            className="el-player"
            key={kind}
            aria-label={title}
          >
            <strong>{title}</strong>
            <div className="el-player-controls">
              <Button
                size="sm"
                type="button"
                disabled={audition !== kind && (busy || !take?.notes.length)}
                onClick={() => (audition === kind ? stop() : run(() => compare(kind)))}
              >
                {audition === kind ? '■ Stop' : '▶ Play'}
              </Button>
              <progress
                aria-label={`${title} playback progress`}
                max={Math.max(duration, 0.001)}
                value={progress[kind]}
              />
              <span>
                {progress[kind].toFixed(1)} / {duration.toFixed(1)}s
              </span>
            </div>
          </Card>
        );
      })}
    </div>
  ) : null;
  return (
    <main className="earloop">
      <div className="el-shell">
        <div className="el-tools">
          <header className="el-heading">
            <h1>Transcription Practice</h1>
            <div className="el-heading-actions">
              <span className="el-hint">
                {syncError ? 'Music Sync Paused' : connected ? 'Synced with Music' : 'Music'}
              </span>
              <Button
                type="button"
                icon
                size="sm"
                variant="ghost"
                aria-label="Transcription Practice Settings"
                disabled={busy || data.recording}
                onClick={() => navigate('/settings/transcription')}
              >
                <Icon name="settings" />
              </Button>
            </div>
          </header>
          <ol className="el-progress" aria-label="Practice Progress">
            {['Listen', 'Record', 'Compare'].map((label, index) => (
              <li
                key={label}
                aria-current={(phase <= 2 ? 0 : phase - 2) === index ? 'step' : undefined}
              >
                {label}
              </li>
            ))}
          </ol>
          {(error || syncError) && (
            <aside className="el-feedback" role="alert">
              <div className="el-feedback-copy">
                <strong>{feedback(error || syncError).title}</strong>
                <p>{feedback(error || syncError).help}</p>
                <details>
                  <summary>Technical Details</summary>
                  <code>{error || syncError}</code>
                </details>
              </div>
              <Button
                size="sm"
                type="button"
                disabled={busy || data.recording}
                onClick={() =>
                  run(async () => {
                    await api().connect();
                    setConnected(true);
                    apply(await api().sync());
                    setSyncError('');
                    setStatus('Synced with Music.');
                  })
                }
              >
                Resync
              </Button>
              <Button
                size="sm"
                type="button"
                variant="ghost"
                aria-label="Dismiss Alert"
                onClick={() => {
                  setError('');
                  setSyncError('');
                }}
              >
                ×
              </Button>
            </aside>
          )}
          <Card as="section" outlined elevation={1} className="el-panel el-focus">
            <div className="el-label">
              {s.completedAt ? 'Practice Saved' : s.track?.artist || 'Apple Music'}
            </div>
            <h2>{s.track?.title || 'Select a Track'}</h2>
            {s.track && (
              <p className="el-hint">
                {s.a.toFixed(1)}–{s.b.toFixed(1)} s · {partLabel(s.target)}
              </p>
            )}
            {!connected || !s.track || !automatic ? (
              <>
                <p>Choose a track in Apple Music.</p>
                <Button
                  size="sm"
                  type="button"
                  intent="primary"
                  disabled={busy || data.recording}
                  onClick={connect}
                >
                  Use Current Track
                </Button>
              </>
            ) : s.completedAt ? (
              <>
                <p>Practice complete. You can still play back both recordings.</p>
                {players}
                <Button
                  size="sm"
                  type="button"
                  intent="primary"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      apply(await api().fresh());
                      setAdjusting(false);
                      await acceptTrack(await api().position());
                      setStatus('');
                    })
                  }
                >
                  New Phrase
                </Button>
              </>
            ) : phase === 1 ? (
              <>
                <p>Set the start and end of the phrase.</p>
                <div className="el-range">
                  <FormField className="el-field" label="Start (s)">
                    <Input
                      size="md"
                      block
                      type="number"
                      min="0"
                      step="0.1"
                      value={a}
                      disabled={immutable}
                      onChange={setA}
                    />
                  </FormField>
                  <FormField className="el-field" label="End (s)">
                    <Input
                      size="md"
                      block
                      type="number"
                      min="0"
                      step="0.1"
                      value={b}
                      disabled={immutable}
                      onChange={setB}
                    />
                  </FormField>
                </div>
                <div className="el-actions">
                  <Button
                    size="sm"
                    type="button"
                    intent="primary"
                    disabled={immutable || !rangeOK}
                    onClick={() =>
                      run(async () => {
                        setAdjusting(true);
                        await api().connect();
                        setConnected(true);
                        setSyncError('');
                        await saveRange();
                        apply(await api().phrase());
                        setStatus('Listen again or sing the phrase before finding the notes.');
                      })
                    }
                  >
                    ▶ Play Phrase
                  </Button>
                  <Button
                    size="sm"
                    type="button"
                    disabled={immutable || !s.listened || Number(a) !== s.a || Number(b) !== s.b}
                    onClick={() =>
                      run(async () => {
                        apply(await api().patch({ recalled: true }));
                        setFinding(true);
                        setAdjusting(false);
                        setCount(0);
                        setStatus('');
                      })
                    }
                  >
                    Find the Notes
                  </Button>
                </div>
              </>
            ) : phase === 3 ? (
              <>
                <p>
                  {data.recording
                    ? 'Recording. Save the take when you finish playing.'
                    : 'Find the notes on your keyboard, then record a take.'}
                </p>
                {!data.device && (
                  <label>
                    MIDI Keyboard
                    <select
                      disabled={busy}
                      value={data.device}
                      onChange={(e) =>
                        run(async () => {
                          apply(await api().device(e.target.value));
                          setCount(0);
                        })
                      }
                    >
                      <option value="">Select a Keyboard</option>
                      {inputs
                        .filter((i) => i.connected)
                        .map((i) => (
                          <option key={i.name} value={i.name}>
                            {i.name}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
                <div className="el-actions">
                  <Button
                    size="sm"
                    type="button"
                    intent="primary"
                    disabled={busy || !data.device || !rangeOK}
                    onClick={record}
                  >
                    {data.recording ? '■ Save Take' : '● Record with Live Notation'}
                  </Button>
                  {data.recording && (
                    <Button
                      size="sm"
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          apply(await api().restartTake());
                          live.current.stop();
                          setCount(0);
                          setStatus('Recording a new take.');
                        })
                      }
                    >
                      Discard and Re-record
                    </Button>
                  )}
                </div>
                {data.device && (
                  <p className="el-hint">
                    {data.device} · Notes played: {count}
                  </p>
                )}
              </>
            ) : (
              <>
                <p>Compare your take with the reference.</p>
                {players}
                {!s.compared && (
                  <p className="el-hint">Play both recordings to unlock the self-assessment.</p>
                )}
                {s.compared && (
                  <>
                    <p>How close was your take?</p>
                    <label>
                      Self-Assessment
                      <select
                        value={s.selfRating}
                        disabled={immutable}
                        onChange={(e) =>
                          run(async () => {
                            apply(
                              await api().patch({
                                selfRating: e.target.value as typeof s.selfRating,
                              })
                            );
                          })
                        }
                      >
                        <option value="">Choose a Rating</option>
                        {Object.entries(RATING_LABELS).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="el-actions">
                      <Button
                        size="sm"
                        type="button"
                        intent="primary"
                        disabled={immutable || !s.selfRating}
                        onClick={() =>
                          run(async () => {
                            apply(await api().patch({ memo }));
                            apply(await api().complete(false));
                            setStatus('');
                          })
                        }
                      >
                        Finish Practice
                      </Button>
                    </div>
                  </>
                )}
              </>
            )}
            {busy && !audition && (
              <Button size="sm" type="button" variant="ghost" onClick={stop}>
                Stop
              </Button>
            )}
            {!s.completedAt && connected && s.track && phase > 1 && !busy && !data.recording && (
              <div className="el-actions el-secondary">
                <Button
                  size="sm"
                  type="button"
                  variant="ghost"
                  onClick={() =>
                    run(async () => {
                      setAdjusting(true);
                      setFinding(false);
                      live.current.stop();
                      playback.current.stop();
                      setStatus('');
                      await api().connect();
                      setConnected(true);
                      apply(await api().sync());
                      setSyncError('');
                    })
                  }
                >
                  Listen Again / Adjust Phrase
                </Button>
                {phase === 4 && (
                  <Button
                    size="sm"
                    type="button"
                    variant="ghost"
                    disabled={!data.device}
                    onClick={record}
                  >
                    Record Another Take
                  </Button>
                )}
              </div>
            )}
            {(status || data.notice) && (
              <p className="el-hint" role="status">
                {status || data.notice}
              </p>
            )}
          </Card>
          {scoreSession && scoreTrack && (
            <PhraseScore
              key={scoreSession.id}
              score={songScore?.score}
              meter={songScore?.meter}
              savedBpm={songScore?.bpm}
              savedTakes={songScore?.takeIds}
              rememberedTempo={trackTempo(data, scoreTrack.id)}
              rememberTempo={(bpm) => api().rememberTrackTempo(scoreTrack.id, bpm)}
              defaults={settings.transcription}
              take={scoreSession.takes.at(-1)}
              previewTarget={scorePane}
              clipboard={scoreClipboard}
              setClipboard={setScoreClipboard}
              title={scoreTrack.title}
              liveNotes={
                data.recording && scoreSession.id === s.id ? liveScore?.notes ?? [] : undefined
              }
              automaticTakeId={automaticTakeId}
              toggleRecording={scoreSession.id === s.id && !s.completedAt ? record : undefined}
              recordingDisabled={busy || !data.device || (!data.recording && !rangeOK)}
              exportScore={(score, meter, bpm, format) =>
                api().exportScore(scoreSession.id, score, meter, bpm, format)
              }
              save={async (score, meter, bpm, takeId) => {
                apply(await api().saveScore(scoreSession.id, score, meter, bpm, takeId));
              }}
            />
          )}
          <details className="el-extra">
            <summary>More Options</summary>
            <Card outlined elevation={1} className="el-panel">
              <div className="el-actions">
                <Button
                  size="sm"
                  type="button"
                  disabled={immutable || !!s.takes.length}
                  onClick={connect}
                >
                  Get Current Track
                </Button>
                <Button
                  size="sm"
                  type="button"
                  disabled={busy || data.recording}
                  onClick={() =>
                    run(async () => {
                      apply(await api().fresh());
                      setAdjusting(false);
                      await acceptTrack(await api().connect());
                      setConnected(true);
                      setStatus('');
                    })
                  }
                >
                  New Phrase
                </Button>
              </div>
              <div className="el-actions">
                {(['A', 'B'] as const).map((point) => (
                  <Button
                    size="sm"
                    type="button"
                    key={point}
                    disabled={immutable || !automatic}
                    onClick={() =>
                      run(async () => {
                        const position = await api().position();
                        if (position.track.id !== s.track?.id)
                          throw new Error('Music switched tracks. Start a new phrase.');
                        if (point === 'A') setA(position.position.toFixed(1));
                        else setB(position.position.toFixed(1));
                        setAdjusting(true);
                      })
                    }
                  >
                    Set {point === 'A' ? 'Start' : 'End'} to Playhead
                  </Button>
                ))}
              </div>
              <label>
                Target Part
                <select
                  value={partLabel(s.target)}
                  disabled={immutable}
                  onChange={(e) =>
                    run(async () => {
                      apply(await api().patch({ target: e.target.value }));
                    })
                  }
                >
                  {PRACTICE_PARTS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <details>
                <summary>Random Track from Playlist</summary>
                <Button
                  size="sm"
                  type="button"
                  disabled={immutable || !automatic}
                  onClick={() =>
                    run(async () => {
                      setPlaylists(await api().playlists());
                      cache.current.clear();
                    })
                  }
                >
                  Load Playlists
                </Button>
                <label>
                  Practice Playlist
                  <select value={playlist} onChange={(e) => setPlaylist(e.target.value)}>
                    <option value="">Select a Playlist</option>
                    {playlists.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                </label>
                <Button
                  size="sm"
                  type="button"
                  disabled={immutable || !playlist || !!s.takes.length}
                  onClick={() =>
                    run(async () => {
                      let tracks = cache.current.get(playlist);
                      if (!tracks) {
                        tracks = await api().tracks(playlist);
                        cache.current.set(playlist, tracks);
                      }
                      const playable = tracks.filter((t) => t.duration > 0);
                      if (!playable.length)
                        throw new Error(
                          'The playlist is empty or the track duration is unavailable.'
                        );
                      const t = playable[Math.floor(Math.random() * playable.length)];
                      await acceptTrack(await api().choose(t.id));
                    })
                  }
                >
                  Play a Random Track
                </Button>
                <p className="el-hint">Set the phrase start and end after the track starts.</p>
              </details>
              <details>
                <summary>Keyboard & Sound</summary>
                <label>
                  MIDI Input
                  <select
                    disabled={busy || data.recording}
                    value={data.device}
                    onChange={(e) => {
                      const device = e.target.value;
                      run(async () => {
                        live.current.stop();
                        apply(await api().device(device));
                        setCount(0);
                        if (device && monitoring.current) await live.current.ready();
                      });
                    }}
                  >
                    <option value="">Select a Keyboard</option>
                    {inputs
                      .filter((i) => i.connected)
                      .map((i) => (
                        <option key={i.name} value={i.name}>
                          {i.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="el-check">
                  <input
                    type="checkbox"
                    checked={monitor}
                    onChange={(e) => {
                      const enabled = e.target.checked;
                      run(async () => {
                        if (enabled) await live.current.ready();
                        else live.current.stop();
                        setMonitor(enabled);
                        monitoring.current = enabled;
                      });
                    }}
                  />
                  Enable Built-in Synth
                </label>
                <label className="el-check">
                  <input
                    type="checkbox"
                    checked={showDisplay}
                    onChange={(e) => setShowDisplay(e.target.checked)}
                  />
                  Show Keyboard and Chord Display
                </label>
                <Button
                  size="sm"
                  type="button"
                  onClick={() => {
                    live.current.stop();
                    playback.current.stop();
                  }}
                >
                  Clear Stuck Notes
                </Button>
                <p className="el-hint">
                  <Link to="/settings/routing">MIDI Routing Settings</Link>
                </p>
              </details>
              <details>
                <summary>Take Editor & Notes</summary>
                <label className="el-check">
                  <input
                    type="checkbox"
                    checked={showNames}
                    onChange={(e) => setShowNames(e.target.checked)}
                  />
                  Show Pitch Names
                </label>
                {take && (
                  <>
                    <div className="el-actions">
                      <Button
                        size="sm"
                        type="button"
                        disabled={immutable || !automatic || !take.notes.length}
                        onClick={() => run(() => compare())}
                      >
                        Play Reference, Then My Take
                      </Button>
                      <Button
                        size="sm"
                        type="button"
                        disabled={busy || data.recording}
                        onClick={() =>
                          run(async () => {
                            live.current.stop();
                            await playback.current.play(take, playOriginal);
                          })
                        }
                      >
                        Play My Take
                      </Button>
                      <Button
                        size="sm"
                        type="button"
                        disabled={immutable}
                        onClick={() =>
                          run(async () => {
                            apply(await api().restoreTake());
                          })
                        }
                      >
                        Restore Original Notes
                      </Button>
                      <label className="el-check">
                        <input
                          type="checkbox"
                          checked={playOriginal}
                          onChange={(e) => setPlayOriginal(e.target.checked)}
                        />
                        Play Original Take
                      </label>
                    </div>
                    <div className="el-notes">
                      <table>
                        <thead>
                          <tr>
                            <th>Pitch</th>
                            <th>Onset</th>
                            <th>Duration</th>
                            <th>Channel</th>
                            <th>Edit</th>
                          </tr>
                        </thead>
                        <tbody>
                          {take.notes.map((n, index) => (
                            <tr key={n.id}>
                              <td>{showNames ? noteName(n.pitch) : `Note ${index + 1}`}</td>
                              <td>{n.start.toFixed(3)} s</td>
                              <td>{n.duration.toFixed(3)} s</td>
                              <td>{n.channel + 1}</td>
                              <td>
                                <Button
                                  size="sm"
                                  type="button"
                                  aria-label={`Lower note ${index + 1} by a semitone`}
                                  disabled={immutable || n.pitch <= 0}
                                  onClick={() =>
                                    run(async () => {
                                      apply(await api().editNote(n.id, n.pitch - 1));
                                    })
                                  }
                                >
                                  −
                                </Button>
                                <Button
                                  size="sm"
                                  type="button"
                                  aria-label={`Raise note ${index + 1} by a semitone`}
                                  disabled={immutable || n.pitch >= 127}
                                  onClick={() =>
                                    run(async () => {
                                      apply(await api().editNote(n.id, n.pitch + 1));
                                    })
                                  }
                                >
                                  +
                                </Button>
                                <Button
                                  size="sm"
                                  type="button"
                                  disabled={immutable}
                                  onClick={() =>
                                    run(async () => {
                                      apply(await api().editNote(n.id, null));
                                    })
                                  }
                                >
                                  Delete Note
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <p className="el-hint">
                      Key duration and sustain pedal events are stored separately. MIDI export uses
                      the original performance.
                    </p>
                  </>
                )}

                <label>
                  Practice Notes
                  <textarea
                    value={memo}
                    disabled={immutable}
                    onChange={(e) => setMemo(e.target.value)}
                    onBlur={() => {
                      if (!immutable && memo !== s.memo)
                        run(async () => {
                          apply(await api().patch({ memo }));
                        });
                    }}
                  />
                </label>
              </details>
              <details>
                <summary>Export</summary>
                <div className="el-actions">
                  {(['json', 'mid', 'md'] as const).map((format, index) => (
                    <Button
                      size="sm"
                      type="button"
                      key={format}
                      disabled={busy || (format === 'mid' && !take)}
                      onClick={() => run(() => api().export(format))}
                    >
                      {['Full Archive (JSON)', 'Original MIDI', 'Practice Notes'][index]}
                    </Button>
                  ))}
                </div>
              </details>
            </Card>
          </details>
          {showDisplay && settings.chordDisplay[0] && (
            <section className="el-original">
              <MidiMessageManagerProvider
                key={displayGeneration}
                source="internal"
                namespace="earloop"
              >
                <ChordDisplayModule moduleId={settings.chordDisplay[0].id} />
              </MidiMessageManagerProvider>
            </section>
          )}
          <details className="el-extra">
            <summary>Practice History · {data.history.length}</summary>
            <Card outlined elevation={1} className="el-panel">
              <label>
                Saved Phrases
                <select
                  value={selectedHistory}
                  onChange={(e) => {
                    setSelectedHistory(e.target.value);
                    setDeletePending(false);
                  }}
                >
                  <option value="">Select a Phrase</option>
                  {[...data.history].reverse().map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.track?.title} · {h.a.toFixed(1)}–{h.b.toFixed(1)}s ·{' '}
                      {!h.completedAt ? 'In Progress' : 'Completed'}
                      {!!h.score?.length && ' · Score Saved'}
                      {h.nextReview && new Date(h.nextReview) <= new Date() ? ' · Review Due' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <div className="el-actions">
                <Button
                  size="sm"
                  type="button"
                  disabled={busy || data.recording || !selectedHistory}
                  onClick={() =>
                    run(async () => {
                      apply(await api().resume(selectedHistory));
                      setSelectedHistory('');
                    })
                  }
                >
                  Resume / Review
                </Button>
                <Button
                  size="sm"
                  type="button"
                  disabled={busy || !selectedHistory}
                  onClick={() => {
                    if (!deletePending) setDeletePending(true);
                    else
                      run(async () => {
                        apply(await api().deleteHistory(selectedHistory));
                        setSelectedHistory('');
                        setDeletePending(false);
                      });
                  }}
                >
                  {deletePending ? 'Confirm Delete' : 'Delete Practice'}
                </Button>
                {deletePending && (
                  <Button size="sm" type="button" onClick={() => setDeletePending(false)}>
                    Cancel
                  </Button>
                )}
              </div>
            </Card>
          </details>
        </div>
        <Card as="aside" outlined elevation={1} className="el-score-pane" aria-label="Score">
          {scoreSession?.id !== s.id && (
            <Button size="sm" type="button" variant="ghost" onClick={() => setSelectedHistory('')}>
              Back to Current Score
            </Button>
          )}
          <div ref={setScorePane}>
            {!scoreSession?.track && (
              <>
                <CardHeader as="header" className="el-score-header">
                  <h2>Score</h2>
                </CardHeader>
                <CardContent>
                  <ScorePreview score={[]} meter={undefined} followEnd={false} />
                </CardContent>
              </>
            )}
          </div>
        </Card>
      </div>
    </main>
  );
}

import React, { useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Card, CardContent, CardHeader, FormField, Input } from '@la-jarre-a-son/ui';
import type { TranscriptionSettings } from 'main/types/Settings';
import { Note, Take } from '../../../earloop/model';
import {
  cleanScoreTies,
  filterScoreNotes,
  isScoreBpm,
  MAX_SONG_SCORE_NOTES,
  pasteAfterRest,
  scoreEditPositions,
  replaceScoreRange,
  ScoreMeter,
  ScoreNote,
  ScoreSubdivision,
  transcribeTake,
} from '../../../earloop/score';
import { estimateTapBpm, recordTempoTap } from '../../../earloop/tapTempo';
import ScorePreview from './ScorePreview';

const emptyScore: ScoreNote[] = [];
const HISTORY_LIMIT = 50;
type ScoreHistory = { undo: ScoreNote[][]; redo: ScoreNote[][] };
const emptyHistory: ScoreHistory = { undo: [], redo: [] };

type Props = {
  score: ScoreNote[] | undefined;
  meter: ScoreMeter | undefined;
  savedBpm: number | undefined;
  savedTakes: string[] | undefined;
  rememberedTempo: number | undefined;
  rememberTempo: (bpm: number) => Promise<void>;
  defaults: TranscriptionSettings;
  take: Take | undefined;
  previewTarget: HTMLElement | null;
  clipboard: ScoreNote[];
  setClipboard: (notes: ScoreNote[]) => void;
  title: string;
  liveNotes: Note[] | undefined;
  automaticTakeId: string | undefined;
  toggleRecording: (() => void) | undefined;
  recordingDisabled: boolean;
  exportScore: (
    score: ScoreNote[],
    meter?: ScoreMeter,
    bpm?: number,
    format?: 'musicxml' | 'mid'
  ) => Promise<boolean>;
  save: (score: ScoreNote[], meter?: ScoreMeter, bpm?: number, takeId?: string) => Promise<void>;
};

export default function PhraseScore({
  score = emptyScore,
  meter,
  savedBpm,
  savedTakes,
  rememberedTempo,
  rememberTempo,
  defaults,
  take,
  previewTarget,
  clipboard,
  setClipboard,
  title,
  liveNotes,
  automaticTakeId,
  toggleRecording,
  recordingDisabled,
  exportScore,
  save,
}: Props): JSX.Element {
  const editorId = useId();
  const [selected, setSelected] = useState<number | null>(null);
  const [lastSelected, setLastSelected] = useState<number | null>(null);
  const [boxSelection, setBoxSelection] = useState<number[]>();
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [savedHistory, setSavedHistory] = useState(emptyHistory);
  const [status, setStatus] = useState<'saved' | 'failed' | null>(null);
  const [bpm, setBpm] = useState(String(rememberedTempo ?? savedBpm ?? defaults.defaultTempo));
  const [tempoTaps, setTempoTaps] = useState<number[]>([]);
  const [inputMeter, setInputMeter] = useState<ScoreMeter>(meter ?? defaults.defaultMeter);
  const [subdivision, setSubdivision] = useState<ScoreSubdivision>(defaults.quantization);
  const [mergeShortRests, setMergeShortRests] = useState(defaults.mergeShortRests);
  const [previewTakeId, setPreviewTakeId] = useState<string>();
  const [draft, setDraft] = useState<{
    takeId: string;
    score: ScoreNote[];
    history: ScoreHistory;
  }>();
  const [dismissedTakeId, setDismissedTakeId] = useState<string>();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [tempoError, setTempoError] = useState(false);
  const live = liveNotes !== undefined;
  const autoPreview = automaticTakeId !== dismissedTakeId && automaticTakeId === take?.id;
  const pendingTake = take && !savedTakes?.includes(take.id) ? take : undefined;
  const source =
    liveNotes ??
    (pendingTake && (autoPreview || pendingTake.id === previewTakeId)
      ? pendingTake.notes
      : undefined);
  const transcription = useMemo(() => {
    if (!source?.length) return null;
    try {
      return {
        score: transcribeTake(source, Number(bpm), inputMeter, subdivision, mergeShortRests),
      };
    } catch (error) {
      return {
        error: error instanceof Error ? error.message : 'Could not generate the score.',
      };
    }
  }, [source, bpm, inputMeter, subdivision, mergeShortRests]);
  const editedPreview = !live && source && draft?.takeId === take?.id ? draft : undefined;
  const combined = useMemo(
    () => transcription?.score && [...score, ...transcription.score],
    [score, transcription]
  );
  const preview = editedPreview?.score ?? combined;
  const visibleScore = preview ?? score;
  const visibleMeter = meter ?? (live || preview ? inputMeter : undefined);
  const visibleBpm = savedBpm ?? (preview ? Number(bpm) : undefined);
  const tooLong = visibleScore.length > MAX_SONG_SCORE_NOTES;
  const history = preview ? editedPreview?.history ?? emptyHistory : savedHistory;
  const closePreview = () => {
    setPreviewTakeId(undefined);
    setDismissedTakeId(automaticTakeId);
    setDraft(undefined);
    setSelected(null);
    setLastSelected(null);
    setBoxSelection(undefined);
  };
  const { written, positions } = useMemo(
    () => scoreEditPositions(visibleScore, visibleMeter),
    [visibleScore, visibleMeter]
  );
  const activeIndex = selected !== null && selected < positions.length ? selected : null;
  const lastIndex =
    activeIndex !== null && lastSelected !== null && lastSelected < positions.length
      ? lastSelected
      : activeIndex;
  const range =
    activeIndex !== null && lastIndex !== null
      ? {
          start: Math.min(activeIndex, lastIndex),
          end: Math.max(activeIndex, lastIndex) + 1,
        }
      : undefined;
  const selectedIndices =
    boxSelection?.filter((index) => index < positions.length) ??
    Array.from({ length: range ? range.end - range.start : 0 }, (_, i) => (range?.start ?? 0) + i);
  const selection = new Set(selectedIndices);
  const [firstSelected] = selectedIndices;
  const afterRest = selection.size === 1 && positions[firstSelected]?.pitch === null;
  const insertAt = afterRest ? firstSelected + 1 : firstSelected ?? written.length;
  const pasteBase = insertAt > written.length ? positions.slice(0, insertAt) : written;
  const canCut = firstSelected !== undefined && firstSelected < written.length;

  const selectNote = (index: number | null, extend = false) => {
    setBoxSelection(undefined);
    if (extend && activeIndex !== null) {
      setLastSelected(index);
      return;
    }
    setSelected(index);
    setLastSelected(null);
  };

  const selectBox = (indices: number[]) => {
    setSelected(indices[0] ?? null);
    setLastSelected(indices.at(-1) ?? null);
    setBoxSelection(indices);
  };

  const persist = async (
    next: ScoreNote[],
    nextMeter?: ScoreMeter,
    nextBpm?: number,
    takeId?: string
  ) => {
    if (savingRef.current) return false;
    savingRef.current = true;
    setSaving(true);
    setStatus(null);
    try {
      await save(cleanScoreTies(next), nextMeter ?? meter, nextBpm ?? savedBpm, takeId);
      closePreview();
      setStatus('saved');
      return true;
    } catch {
      setStatus('failed');
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const applyEdit = async (next: ScoreNote[], nextHistory: ScoreHistory) => {
    if (live || savingRef.current) return false;
    if (preview && take) {
      setDraft({
        takeId: take.id,
        score: cleanScoreTies(next),
        history: nextHistory,
      });
      setStatus(null);
      return true;
    }
    if (!(await persist(next))) return false;
    setSavedHistory(nextHistory);
    return true;
  };

  const edit = (next: ScoreNote[]) =>
    applyEdit(next, {
      undo: [...history.undo, visibleScore].slice(-HISTORY_LIMIT),
      redo: [],
    });

  const moveHistory = async (direction: keyof ScoreHistory) => {
    const other = direction === 'undo' ? 'redo' : 'undo';
    const entries = history[direction];
    const next = entries.at(-1);
    if (!next) return;
    const nextHistory = {
      ...history,
      [direction]: entries.slice(0, -1),
      [other]: [...history[other], visibleScore],
    };
    if (await applyEdit(next, nextHistory)) selectNote(null);
  };

  const savePreview = async () => {
    if (
      preview &&
      pendingTake &&
      !tooLong &&
      (await persist(preview, visibleMeter, visibleBpm, pendingTake.id))
    )
      setSavedHistory(history);
  };

  const historyKeys = async (event: React.KeyboardEvent) => {
    if (live || event.altKey || (!event.metaKey && !event.ctrlKey)) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && !(key === 'y' && !event.shiftKey)) return;
    event.preventDefault();
    if (!event.repeat) await moveHistory(event.shiftKey || key === 'y' ? 'redo' : 'undo');
  };

  const pasted = !clipboard.length
    ? undefined
    : afterRest
    ? pasteAfterRest(pasteBase, insertAt, clipboard, visibleMeter ?? 4)
    : replaceScoreRange(pasteBase, insertAt, insertAt, clipboard);
  const conflict = afterRest && clipboard.length > 0 && !pasted;
  const canPaste = pasted && pasted.length <= MAX_SONG_SCORE_NOTES;
  const copyNotes = async (cut: boolean) => {
    if (firstSelected === undefined || (cut && !canCut) || live || saving) return;
    const notes = filterScoreNotes(positions, (index) => selection.has(index));
    if (cut) {
      const remaining = filterScoreNotes(written, (index) => !selection.has(index));
      if (!(await edit(remaining))) return;
      selectNote(firstSelected < remaining.length ? firstSelected : null);
    }
    setClipboard(notes);
  };
  const pasteNotes = async (shiftLater = false) => {
    const next = shiftLater ? replaceScoreRange(pasteBase, insertAt, insertAt, clipboard) : pasted;
    if (!next || next.length > MAX_SONG_SCORE_NOTES || !(await edit(next))) return;
    selectNote(insertAt);
    setLastSelected(insertAt + clipboard.length - 1);
  };
  const scoreKeys = async (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey) return;
    if (!event.metaKey && !event.ctrlKey) {
      if (event.key === 'Escape') {
        event.preventDefault();
        selectNote(null);
      }
      if (visibleScore.length && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
        event.preventDefault();
        const cursor = event.shiftKey ? lastIndex : activeIndex;
        const step = event.key === 'ArrowRight' ? 1 : -1;
        const index =
          cursor === null ? 0 : Math.max(0, Math.min(positions.length - 1, cursor + step));
        selectNote(index, event.shiftKey);
      }
      return;
    }
    if (event.shiftKey) return;
    const key = event.key.toLowerCase();
    if (!['x', 'c', 'v'].includes(key)) return;
    event.preventDefault();
    if (event.repeat) return;
    if (key === 'v') await pasteNotes();
    else await copyNotes(key === 'x');
  };

  const updateTempo = (value: string) => {
    setBpm(value);
    setTempoError(false);
    const next = Number(value);
    if (isScoreBpm(next)) rememberTempo(next).catch(() => setTempoError(true));
  };

  const tapTempo = () => {
    const taps = recordTempoTap(tempoTaps, performance.now());
    setTempoTaps(taps);
    const estimate = estimateTapBpm(taps);
    if (estimate !== undefined && taps !== tempoTaps) updateTempo(String(estimate));
  };

  const download = async (format: 'musicxml' | 'mid') => {
    setExportError('');
    setExporting(true);
    try {
      await exportScore(visibleScore, visibleMeter, visibleBpm, format);
    } catch {
      setExportError('Export failed. Try again.');
    } finally {
      setExporting(false);
    }
  };
  const tapEstimate = estimateTapBpm(tempoTaps);
  let tapHint = 'Click or press Space on each beat';
  if (tempoTaps.length === 1) tapHint = 'Tap again';
  if (tapEstimate !== undefined) tapHint = `Estimated: ${tapEstimate} BPM`;
  let scoreTitle = preview ? 'Song Score Preview' : 'Song Score';
  if (live) scoreTitle = 'Live Score';

  return (
    <>
      {previewTarget &&
        createPortal(
          <>
            <CardHeader as="header" className="el-score-header">
              <h2>{scoreTitle}</h2>
              <span className="el-score-title">{title}</span>
            </CardHeader>
            <CardContent onKeyDown={historyKeys}>
              {!live &&
                (visibleScore.length > 0 ||
                  clipboard.length > 0 ||
                  history.undo.length > 0 ||
                  history.redo.length > 0) && (
                  <>
                    <div className="el-actions">
                      <Button
                        size="sm"
                        type="button"
                        disabled={saving || !history.undo.length}
                        onClick={() => moveHistory('undo')}
                        aria-keyshortcuts="Meta+Z Control+Z"
                      >
                        Undo
                      </Button>
                      <Button
                        size="sm"
                        type="button"
                        disabled={saving || !history.redo.length}
                        onClick={() => moveHistory('redo')}
                        aria-keyshortcuts="Meta+Shift+Z Control+Shift+Z Control+Y"
                      >
                        Redo
                      </Button>
                      <Button
                        size="sm"
                        type="button"
                        disabled={!canCut || saving}
                        onClick={() => copyNotes(true)}
                      >
                        Cut
                      </Button>
                      <Button
                        size="sm"
                        type="button"
                        disabled={!selection.size || saving}
                        onClick={() => copyNotes(false)}
                      >
                        Copy
                      </Button>
                      <Button
                        size="sm"
                        type="button"
                        disabled={!canPaste || saving}
                        onClick={() => pasteNotes()}
                      >
                        {afterRest
                          ? 'Paste After Rest'
                          : selection.size
                          ? 'Paste Before'
                          : 'Paste at End'}
                      </Button>
                      {conflict && (
                        <Button
                          size="sm"
                          type="button"
                          disabled={
                            saving || pasteBase.length + clipboard.length > MAX_SONG_SCORE_NOTES
                          }
                          onClick={() => pasteNotes(true)}
                        >
                          Insert &amp; Shift
                        </Button>
                      )}
                      {selection.size > 0 && (
                        <span className="el-hint" role="status">
                          {selection.size} selected
                        </span>
                      )}
                    </div>
                    {visibleScore.length > 0 && (
                      <p id={`${editorId}-selection-help`} className="el-hint">
                        {conflict
                          ? 'Not enough silence. Insert & Shift moves later notes to the right.'
                          : afterRest
                          ? 'Paste starts after this rest and uses the silence that follows.'
                          : 'Click a rest to paste after it. Drag to select notes and rests, or use Shift with a click or arrow key.'}
                      </p>
                    )}
                  </>
                )}
              <ScorePreview
                score={positions}
                meter={visibleMeter}
                followEnd={live}
                selection={selection}
                onSelect={live || saving ? undefined : selectNote}
                onBoxSelect={live || saving ? undefined : selectBox}
                onKeyDown={live || saving ? undefined : scoreKeys}
                describedBy={visibleScore.length > 0 ? `${editorId}-selection-help` : undefined}
              />
              {transcription?.error && <p role="alert">{transcription.error}</p>}
              {!live && tooLong && (
                <p role="alert">
                  The song score can contain up to {MAX_SONG_SCORE_NOTES} notes or rests.
                </p>
              )}
              {!live && (preview || visibleScore.length > 0) && (
                <div className="el-actions">
                  {preview && (
                    <Button
                      size="sm"
                      type="button"
                      disabled={saving || tooLong}
                      intent="primary"
                      onClick={savePreview}
                    >
                      {score.length ? 'Append to Song Score' : 'Save Song Score'}
                    </Button>
                  )}
                  {visibleScore.length > 0 && (
                    <>
                      <Button
                        size="sm"
                        type="button"
                        disabled={exporting || tooLong}
                        onClick={() => download('musicxml')}
                      >
                        Export MusicXML
                      </Button>
                      <Button
                        size="sm"
                        type="button"
                        disabled={exporting || tooLong}
                        onClick={() => download('mid')}
                      >
                        Export Score MIDI
                      </Button>
                    </>
                  )}
                  {preview && (
                    <Button size="sm" type="button" disabled={saving} onClick={closePreview}>
                      Discard Preview
                    </Button>
                  )}
                </div>
              )}
              {exportError && <p role="alert">{exportError}</p>}
              {status === 'saved' && <p role="status">Score saved.</p>}
              {status === 'failed' && <p role="alert">Could not save the score. Try again.</p>}
            </CardContent>
          </>,
          previewTarget
        )}
      {(!!take?.notes.length || live || toggleRecording) && (
        <details className="el-extra el-score" open>
          <summary>Notation</summary>
          <Card outlined elevation={1} className="el-panel">
            <h3>MIDI Transcription</h3>
            {toggleRecording && (
              <Button
                size="sm"
                type="button"
                disabled={recordingDisabled || saving || !!editedPreview}
                intent={live ? 'danger' : 'primary'}
                onClick={toggleRecording}
              >
                {live ? 'Stop Recording' : 'Start Live Notation'}
              </Button>
            )}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                setStatus(null);
                if (pendingTake && !live) {
                  selectNote(null);
                  setPreviewTakeId(pendingTake.id);
                }
              }}
            >
              <div className="el-actions">
                <div className="el-tempo">
                  <FormField className="el-field" label="Tempo (BPM)">
                    <Input
                      size="md"
                      block
                      id={`${editorId}-bpm`}
                      type="number"
                      min="20"
                      max="300"
                      step="any"
                      value={bpm}
                      disabled={!!editedPreview}
                      required
                      onChange={(value) => {
                        updateTempo(value);
                        setTempoTaps([]);
                      }}
                    />
                  </FormField>
                  <Button
                    size="sm"
                    type="button"
                    aria-describedby={`${editorId}-tap-hint`}
                    onClick={tapTempo}
                    disabled={!!editedPreview}
                    onKeyDown={(event) => {
                      if (event.repeat && (event.key === ' ' || event.key === 'Enter'))
                        event.preventDefault();
                    }}
                  >
                    Tap Tempo
                  </Button>
                  <span id={`${editorId}-tap-hint`} className="el-hint" role="status">
                    {tapHint}
                  </span>
                  {tempoTaps.length > 1 && (
                    <Button
                      size="sm"
                      type="button"
                      variant="ghost"
                      onClick={() => setTempoTaps([])}
                    >
                      Reset Taps
                    </Button>
                  )}
                </div>
                {tempoError && <span role="alert">Could not remember this track’s tempo.</span>}
                <label htmlFor={`${editorId}-meter`}>
                  Time Signature
                  <select
                    id={`${editorId}-meter`}
                    value={inputMeter}
                    disabled={!!editedPreview}
                    onChange={(event) => setInputMeter(Number(event.target.value) as ScoreMeter)}
                  >
                    <option value="2">2/4</option>
                    <option value="3">3/4</option>
                    <option value="4">4/4</option>
                  </select>
                </label>
                <label htmlFor={`${editorId}-subdivision`}>
                  Quantization
                  <select
                    id={`${editorId}-subdivision`}
                    value={subdivision}
                    disabled={!!editedPreview}
                    onChange={(event) =>
                      setSubdivision(Number(event.target.value) as ScoreSubdivision)
                    }
                  >
                    <option value="4">Quarter Note</option>
                    <option value="8">Eighth Note</option>
                    <option value="16">Sixteenth Note</option>
                  </select>
                </label>
              </div>
              <label
                className="el-check"
                htmlFor={`${editorId}-merge-rests`}
                title="Extend the preceding note across a sixteenth-note rest between notes"
              >
                <input
                  id={`${editorId}-merge-rests`}
                  type="checkbox"
                  checked={mergeShortRests}
                  disabled={!!editedPreview}
                  onChange={(event) => setMergeShortRests(event.target.checked)}
                />
                Merge Short Rests
              </label>
              {!!pendingTake?.notes.length && !live && !preview && (
                <Button size="sm" type="submit" disabled={saving}>
                  Preview Take
                </Button>
              )}
            </form>
          </Card>
        </details>
      )}
    </>
  );
}

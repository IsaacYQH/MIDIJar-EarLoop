import React, { useId, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Card, CardContent, CardHeader, FormField, Input } from '@la-jarre-a-son/ui';
import type { TranscriptionSettings } from 'main/types/Settings';
import { Note, noteName, Take } from '../../../earloop/model';
import {
  cleanScoreTies,
  isScoreBpm,
  MAX_SCORE_NOTES,
  MAX_SCORE_PITCH,
  MIN_SCORE_PITCH,
  ORDERED_DURATIONS,
  replaceScoreRange,
  SCORE_DURATIONS,
  ScoreDuration,
  ScoreMeter,
  ScoreNote,
  ScoreSubdivision,
  transcribeTake,
} from '../../../earloop/score';
import { estimateTapBpm, recordTempoTap } from '../../../earloop/tapTempo';
import ScorePreview from './ScorePreview';

const pitches = Array.from(
  { length: MAX_SCORE_PITCH - MIN_SCORE_PITCH + 1 },
  (_, index) => index + MIN_SCORE_PITCH
);
const emptyScore: ScoreNote[] = [];

type Props = {
  score: ScoreNote[] | undefined;
  meter: ScoreMeter | undefined;
  savedBpm: number | undefined;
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
  exportScore: (score: ScoreNote[], meter?: ScoreMeter, bpm?: number) => Promise<boolean>;
  save: (score: ScoreNote[], meter?: ScoreMeter, bpm?: number) => Promise<void>;
};

export default function PhraseScore({
  score = emptyScore,
  meter,
  savedBpm,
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
  const [pitch, setPitch] = useState<number | null>(60);
  const [duration, setDuration] = useState<ScoreDuration>('q');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<'saved' | 'failed' | null>(null);
  const [bpm, setBpm] = useState(String(rememberedTempo ?? savedBpm ?? defaults.defaultTempo));
  const [tempoTaps, setTempoTaps] = useState<number[]>([]);
  const [inputMeter, setInputMeter] = useState<ScoreMeter>(meter ?? defaults.defaultMeter);
  const [subdivision, setSubdivision] = useState<ScoreSubdivision>(defaults.quantization);
  const [mergeShortRests, setMergeShortRests] = useState(defaults.mergeShortRests);
  const [previewTakeId, setPreviewTakeId] = useState<string>();
  const [draft, setDraft] = useState<{ takeId: string; score: ScoreNote[] }>();
  const [dismissedTakeId, setDismissedTakeId] = useState<string>();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [tempoError, setTempoError] = useState(false);
  const live = liveNotes !== undefined;
  const autoPreview = automaticTakeId !== dismissedTakeId && automaticTakeId === take?.id;
  const source =
    liveNotes ?? (take && (autoPreview || take.id === previewTakeId) ? take.notes : undefined);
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
  const preview = editedPreview?.score ?? transcription?.score;
  const visibleScore = preview ?? (live ? emptyScore : score);
  const visibleMeter = live || preview ? inputMeter : meter;
  const visibleBpm = preview ? Number(bpm) : savedBpm;
  const closePreview = () => {
    setPreviewTakeId(undefined);
    setDismissedTakeId(automaticTakeId);
    setDraft(undefined);
    setSelected(null);
    setLastSelected(null);
  };
  const activeIndex = selected !== null && selected < visibleScore.length ? selected : null;
  const lastIndex =
    activeIndex !== null && lastSelected !== null && lastSelected < visibleScore.length
      ? lastSelected
      : activeIndex;
  const range =
    activeIndex !== null && lastIndex !== null
      ? {
          start: Math.min(activeIndex, lastIndex),
          end: Math.max(activeIndex, lastIndex) + 1,
        }
      : undefined;
  const insertAt = range?.start ?? visibleScore.length;

  const selectNote = (index: number | null, extend = false, notes = visibleScore) => {
    if (extend && activeIndex !== null) {
      setLastSelected(index);
      return;
    }
    setSelected(index);
    setLastSelected(null);
    if (index !== null) {
      setPitch(notes[index].pitch);
      setDuration(notes[index].duration);
    }
  };

  const persist = async (next: ScoreNote[], nextMeter = meter, nextBpm = savedBpm) => {
    setSaving(true);
    setStatus(null);
    try {
      await save(cleanScoreTies(next), nextMeter, nextBpm);
      closePreview();
      setStatus('saved');
      return true;
    } catch {
      setStatus('failed');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const edit = async (next: ScoreNote[]) => {
    if (live || saving) return false;
    if (preview && take) {
      setDraft({ takeId: take.id, score: cleanScoreTies(next) });
      setStatus(null);
      return true;
    }
    return persist(next);
  };

  const canPaste =
    clipboard.length > 0 && visibleScore.length + clipboard.length <= MAX_SCORE_NOTES;
  const copyNotes = async (cut: boolean) => {
    if (!range || live || saving) return;
    const notes = cleanScoreTies(visibleScore.slice(range.start, range.end));
    if (cut) {
      const remaining = replaceScoreRange(visibleScore, range.start, range.end);
      if (!(await edit(remaining))) return;
      selectNote(range.start < remaining.length ? range.start : null, false, remaining);
    }
    setClipboard(notes);
  };
  const pasteNotes = async () => {
    if (!canPaste || !(await edit(replaceScoreRange(visibleScore, insertAt, insertAt, clipboard))))
      return;
    setSelected(insertAt);
    setLastSelected(insertAt + clipboard.length - 1);
    setPitch(clipboard[0].pitch);
    setDuration(clipboard[0].duration);
  };
  const scoreKeys = async (event: React.KeyboardEvent<HTMLDivElement>) => {
    if ((!event.metaKey && !event.ctrlKey) || event.altKey || event.shiftKey) return;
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

  const download = async () => {
    setExportError('');
    setExporting(true);
    try {
      await exportScore(visibleScore, visibleMeter, visibleBpm);
    } catch {
      setExportError('Export failed. Try again.');
    } finally {
      setExporting(false);
    }
  };
  const tapEstimate = estimateTapBpm(tempoTaps);
  const noteOptions = visibleScore.map((note, index) => (
    <option key={index} value={index}>
      {index + 1}. {note.pitch === null ? 'Rest' : noteName(note.pitch)} ·{' '}
      {SCORE_DURATIONS[note.duration]}
    </option>
  ));
  let tapHint = 'Click or press Space on each beat';
  if (tempoTaps.length === 1) tapHint = 'Tap again';
  if (tapEstimate !== undefined) tapHint = `Estimated: ${tapEstimate} BPM`;
  let scoreTitle = preview ? 'Score Preview' : 'Score';
  if (live) scoreTitle = 'Live Score';
  const noteAction = activeIndex === null ? 'Add' : 'Update';

  return (
    <details className="el-extra el-score" open={!!take?.notes.length || live || !!toggleRecording}>
      <summary>Notation · {score.length} notes or rests</summary>
      <Card outlined elevation={1} className="el-panel">
        {previewTarget &&
          createPortal(
            <>
              <CardHeader as="header" className="el-score-header">
                <h2>{scoreTitle}</h2>
                <span className="el-score-title">{title}</span>
              </CardHeader>
              <CardContent>
                {!live && (visibleScore.length > 0 || clipboard.length > 0) && (
                  <>
                    <div className="el-actions">
                      <Button
                        size="sm"
                        type="button"
                        disabled={!range || saving}
                        onClick={() => copyNotes(true)}
                      >
                        Cut
                      </Button>
                      <Button
                        size="sm"
                        type="button"
                        disabled={!range || saving}
                        onClick={() => copyNotes(false)}
                      >
                        Copy
                      </Button>
                      <Button
                        size="sm"
                        type="button"
                        disabled={!canPaste || saving}
                        onClick={pasteNotes}
                      >
                        {range ? 'Paste Before' : 'Paste at End'}
                      </Button>
                      {range && (
                        <span className="el-hint" role="status">
                          Selected:{' '}
                          {range.end === range.start + 1
                            ? range.end
                            : `${range.start + 1}–${range.end}`}
                        </span>
                      )}
                    </div>
                    {visibleScore.length > 0 && (
                      <p id={`${editorId}-selection-help`} className="el-hint">
                        Click a note, then Shift-click to select a range. Use ⌘X, ⌘C or ⌘V with the
                        score focused.
                      </p>
                    )}
                  </>
                )}
                <ScorePreview
                  score={visibleScore}
                  meter={visibleMeter}
                  followEnd={live}
                  selection={range}
                  onSelect={live || saving ? undefined : selectNote}
                  onKeyDown={live || saving ? undefined : scoreKeys}
                  describedBy={visibleScore.length > 0 ? `${editorId}-selection-help` : undefined}
                />
                {transcription?.error && <p role="alert">{transcription.error}</p>}
                {!live && (preview || visibleScore.length > 0) && (
                  <div className="el-actions">
                    {preview && (
                      <Button
                        size="sm"
                        type="button"
                        disabled={saving}
                        intent="primary"
                        onClick={() => persist(preview, inputMeter, Number(bpm))}
                      >
                        {score.length ? 'Replace Saved Score' : 'Save Score'}
                      </Button>
                    )}
                    {visibleScore.length > 0 && (
                      <Button size="sm" type="button" disabled={exporting} onClick={download}>
                        Export MusicXML
                      </Button>
                    )}
                    {preview && (
                      <Button size="sm" type="button" disabled={saving} onClick={closePreview}>
                        Discard Preview
                      </Button>
                    )}
                  </div>
                )}
                {exportError && <p role="alert">{exportError}</p>}
              </CardContent>
            </>,
            previewTarget
          )}
        {(!!take?.notes.length || toggleRecording) && (
          <section>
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
                if (take && !live) {
                  selectNote(null);
                  setPreviewTakeId(take.id);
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
              {!!take?.notes.length && !live && !preview && (
                <Button size="sm" type="submit" disabled={saving}>
                  Preview Take
                </Button>
              )}
            </form>
          </section>
        )}
        <label htmlFor={`${editorId}-position`}>
          Edit Position
          <select
            id={`${editorId}-position`}
            value={activeIndex ?? ''}
            disabled={live || saving}
            onChange={(event) => {
              const { value } = event.target;
              selectNote(value === '' ? null : Number(value));
            }}
          >
            <option value="">Append a Note</option>
            {noteOptions}
          </select>
        </label>
        {activeIndex !== null && visibleScore.length > 1 && (
          <label htmlFor={`${editorId}-range-end`}>
            Selection End
            <select
              id={`${editorId}-range-end`}
              value={lastIndex ?? activeIndex}
              disabled={live || saving}
              onChange={(event) => setLastSelected(Number(event.target.value))}
            >
              {noteOptions}
            </select>
          </label>
        )}
        <div className="el-actions">
          <label htmlFor={`${editorId}-pitch`}>
            Pitch
            <select
              id={`${editorId}-pitch`}
              value={pitch ?? 'rest'}
              disabled={saving}
              onChange={(event) =>
                setPitch(event.target.value === 'rest' ? null : Number(event.target.value))
              }
            >
              <option value="rest">Rest</option>
              {pitches.map((value) => (
                <option key={value} value={value}>
                  {noteName(value)}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor={`${editorId}-duration`}>
            Note Value
            <select
              id={`${editorId}-duration`}
              value={duration}
              disabled={saving}
              onChange={(event) => setDuration(event.target.value as ScoreDuration)}
            >
              {ORDERED_DURATIONS.map((value) => (
                <option key={value} value={value}>
                  {SCORE_DURATIONS[value]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="el-actions">
          <Button
            size="sm"
            type="button"
            disabled={
              live ||
              saving ||
              (range !== undefined && range.end - range.start > 1) ||
              (activeIndex === null && visibleScore.length >= MAX_SCORE_NOTES)
            }
            onClick={async () => {
              const next = [...visibleScore];
              const index = activeIndex ?? next.length;
              const tie = next[index]?.pitch === pitch ? next[index].tie : undefined;
              next[index] = tie ? { pitch, duration, tie } : { pitch, duration };
              await edit(next);
            }}
          >
            {noteAction} {preview ? 'Note' : 'and Save'}
          </Button>
          {range && (
            <Button
              size="sm"
              type="button"
              disabled={live || saving}
              onClick={async () => {
                if (await edit(replaceScoreRange(visibleScore, range.start, range.end)))
                  selectNote(null);
              }}
            >
              Delete Selection
            </Button>
          )}
          {status === 'saved' && <span role="status">Score saved.</span>}
          {status === 'failed' && <span role="alert">Could not save the score. Try again.</span>}
        </div>
      </Card>
    </details>
  );
}

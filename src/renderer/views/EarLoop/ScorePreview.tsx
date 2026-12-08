import React, { useEffect, useRef } from 'react';
import {
  Accidental,
  BarlineType,
  Beam,
  Dot,
  Formatter,
  Fraction,
  Renderer,
  Stave,
  StaveNote,
  StaveTie,
  Voice,
} from 'vexflow';
import { noteName } from '../../../earloop/model';
import {
  SCORE_DURATIONS,
  SCORE_TICKS,
  ScoreMeter,
  ScoreNote,
  scoreMeasures,
} from '../../../earloop/score';
import { noteToVex } from '../../components/Notation/utils';

const NOTES_PER_LINE = 8;

function staffNote({ pitch, duration }: ScoreNote): StaveNote {
  const spelling = pitch === null ? null : noteToVex(noteName(pitch).replace('♯', '#'));
  const dotted = duration.endsWith('d');
  const value = dotted ? duration.slice(0, -1) : duration;
  const rest = pitch === null ? 'r' : '';
  const note = new StaveNote({
    keys: [spelling?.key ?? 'b/4'],
    duration: `${value}${dotted ? 'd' : ''}${rest}`,
  });
  if (dotted) Dot.buildAndAttach([note], { all: true });
  return note;
}

export default function ScorePreview({
  score,
  meter,
  followEnd,
  selection,
  onSelect,
  onKeyDown,
  describedBy,
}: {
  score: ScoreNote[];
  meter: ScoreMeter | undefined;
  followEnd: boolean;
  selection?: { start: number; end: number };
  onSelect?: (index: number | null, extend: boolean) => void;
  onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
  describedBy?: string;
}): JSX.Element {
  const container = useRef<HTMLDivElement>(null);
  const start = selection?.start ?? 0;
  const end = selection?.end ?? 0;

  useEffect(() => {
    const element = container.current;
    if (!element) return undefined;
    const groupedRows = meter
      ? scoreMeasures(score, meter)
      : Array.from({ length: Math.ceil(score.length / NOTES_PER_LINE) }, (_, line) =>
          score.slice(line * NOTES_PER_LINE, (line + 1) * NOTES_PER_LINE)
        );
    const rows = groupedRows.length ? groupedRows : [[]];
    const width = Math.max(450, ...rows.map((row) => 75 + row.length * 34));
    const lineHeight = 145;
    const renderer = new Renderer(element, Renderer.Backends.SVG);
    renderer.resize(width, lineHeight * rows.length);
    const context = renderer.getContext();
    const svg = element.querySelector('svg');
    let sourceIndex = 0;
    let remainingTicks = score.length ? SCORE_TICKS[score[0].duration] : 0;

    rows.forEach((row, line) => {
      const notes = row.map(staffNote);
      const stave = new Stave(10, 12 + lineHeight * line, width - 20).addClef('treble');
      if (meter && line === 0) stave.addTimeSignature(`${meter}/4`);
      stave
        .setEndBarType(meter ? BarlineType.SINGLE : BarlineType.NONE)
        .setContext(context)
        .draw();
      if (!notes.length) return;
      const voice = new Voice().setMode(Voice.Mode.SOFT).addTickables(notes);
      const beams = meter ? Beam.generateBeams(notes, { groups: [new Fraction(1, 4)] }) : [];
      Accidental.applyAccidentals([voice], 'C');
      new Formatter().joinVoices([voice]).formatToStave([voice], stave);
      voice.draw(context, stave);
      beams.forEach((beam) => beam.setContext(context).draw());

      if (line > 0 && rows[line - 1].at(-1)?.tie)
        new StaveTie({ last_note: notes[0] }).setContext(context).draw();
      row.forEach((note, index) => {
        if (note.tie)
          new StaveTie({
            first_note: notes[index],
            last_note: notes[index + 1],
          })
            .setContext(context)
            .draw();
        // A bar line may split one source note into multiple glyphs.
        if (sourceIndex >= score.length) return;
        const bounds = notes[index].getBoundingBox();
        const hit = element.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'rect');
        hit.dataset.noteIndex = String(sourceIndex);
        hit.setAttribute('x', String(bounds.getX() - 4));
        hit.setAttribute('y', String(bounds.getY() - 4));
        hit.setAttribute('width', String(bounds.getW() + 8));
        hit.setAttribute('height', String(Math.max(12, bounds.getH() + 8)));
        hit.setAttribute('rx', '4');
        svg?.appendChild(hit);
        remainingTicks -= SCORE_TICKS[note.duration];
        if (remainingTicks === 0) {
          sourceIndex += 1;
          if (sourceIndex < score.length) remainingTicks = SCORE_TICKS[score[sourceIndex].duration];
        }
      });
    });

    if (followEnd) {
      const pane = element.closest('.el-score-pane');
      if (pane) pane.scrollTop = pane.scrollHeight;
    }

    return () => element.replaceChildren();
  }, [score, meter, followEnd]);

  useEffect(() => {
    container.current?.querySelectorAll<SVGElement>('[data-note-index]').forEach((hit) => {
      const index = Number(hit.dataset.noteIndex);
      hit.toggleAttribute('data-selected', start <= index && index < end);
    });
  }, [score, meter, followEnd, start, end]);

  const description = score
    .map(
      ({ pitch, duration }) =>
        `${pitch === null ? 'rest' : noteName(pitch)} ${SCORE_DURATIONS[duration]}`
    )
    .join(', ');

  return (
    // The score handles note selection and clipboard shortcuts when focused.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-static-element-interactions
    <div
      className="el-score-preview"
      ref={container}
      role={onSelect ? 'group' : 'img'}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={onSelect ? 0 : undefined}
      data-editable={onSelect ? '' : undefined}
      aria-label={meter ? `${meter}/4 time, ${description}` : description || 'Blank staff'}
      aria-describedby={onSelect ? describedBy : undefined}
      onClick={
        onSelect &&
        ((event) => {
          if (!(event.target instanceof Element)) return;
          const hit = event.target.closest<SVGElement>('[data-note-index]');
          event.currentTarget.focus({ preventScroll: true });
          onSelect(hit ? Number(hit.dataset.noteIndex) : null, !!hit && event.shiftKey);
        })
      }
      onKeyDown={onKeyDown}
    />
  );
}

ScorePreview.defaultProps = {
  selection: undefined,
  onSelect: undefined,
  onKeyDown: undefined,
  describedBy: undefined,
};

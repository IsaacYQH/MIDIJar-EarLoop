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
const BOX_DRAG_THRESHOLD = 4;

function svgPoint(svg: SVGSVGElement, x: number, y: number): DOMPoint | undefined {
  const transform = svg.getScreenCTM();
  if (!transform) return undefined;
  return new DOMPoint(x, y).matrixTransform(transform.inverse());
}

function drawSelectionBox(box: SVGRectElement, origin: DOMPoint, point: DOMPoint): void {
  box.setAttribute('x', String(Math.min(origin.x, point.x)));
  box.setAttribute('y', String(Math.min(origin.y, point.y)));
  box.setAttribute('width', String(Math.abs(origin.x - point.x)));
  box.setAttribute('height', String(Math.abs(origin.y - point.y)));
  box.setAttribute('data-box-visible', '');
}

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
  onBoxSelect,
  onKeyDown,
  describedBy,
}: {
  score: ScoreNote[];
  meter: ScoreMeter | undefined;
  followEnd: boolean;
  selection?: ReadonlySet<number>;
  onSelect?: (index: number | null, extend: boolean) => void;
  onBoxSelect?: (indices: number[]) => void;
  onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
  describedBy?: string;
}): JSX.Element {
  const container = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; origin: DOMPoint; started: boolean }>();
  const suppressClick = useRef(false);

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

    const box = element.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'rect');
    box.setAttribute('data-selection-box', '');
    svg?.appendChild(box);

    if (followEnd) {
      const pane = element.closest('.el-score-pane');
      if (pane) pane.scrollTop = pane.scrollHeight;
    }

    return () => element.replaceChildren();
  }, [score, meter, followEnd]);

  useEffect(() => {
    container.current?.querySelectorAll<SVGElement>('[data-note-index]').forEach((hit) => {
      const index = Number(hit.dataset.noteIndex);
      hit.toggleAttribute('data-selected', !!selection?.has(index));
    });
  }, [score, meter, followEnd, selection]);

  const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!onBoxSelect || event.button !== 0 || event.pointerType === 'touch') return;
    const svg = event.currentTarget.querySelector('svg');
    const origin = svg && svgPoint(svg, event.clientX, event.clientY);
    suppressClick.current = false;
    if (origin) {
      drag.current = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        origin,
        started: false,
      };
    }
  };

  const moveDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId || !onBoxSelect) return;
    const element = event.currentTarget;
    if (!gesture.started) {
      if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < BOX_DRAG_THRESHOLD)
        return;
      gesture.started = true;
      suppressClick.current = true;
      element.focus({ preventScroll: true });
      element.setPointerCapture(event.pointerId);
    }
    const box = element.querySelector<SVGRectElement>('[data-selection-box]');
    const point =
      box?.ownerSVGElement && svgPoint(box.ownerSVGElement, event.clientX, event.clientY);
    if (box && point) drawSelectionBox(box, gesture.origin, point);
  };

  const finishDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    drag.current = undefined;
    const box = event.currentTarget.querySelector<SVGRectElement>('[data-selection-box]');
    if (!box || !gesture.started) return;
    if (event.type === 'pointerup' && box.ownerSVGElement && onBoxSelect) {
      const point = svgPoint(box.ownerSVGElement, event.clientX, event.clientY);
      if (point) {
        drawSelectionBox(box, gesture.origin, point);
        const bounds = box.getBBox();
        const indices = new Set<number>();
        event.currentTarget.querySelectorAll<SVGRectElement>('[data-note-index]').forEach((hit) => {
          const note = hit.getBBox();
          if (
            note.x <= bounds.x + bounds.width &&
            note.x + note.width >= bounds.x &&
            note.y <= bounds.y + bounds.height &&
            note.y + note.height >= bounds.y
          ) {
            indices.add(Number(hit.dataset.noteIndex));
          }
        });
        onBoxSelect([...indices]);
      }
    }
    box.removeAttribute('data-box-visible');
  };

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
          if (suppressClick.current) {
            suppressClick.current = false;
            return;
          }
          const hit = event.target.closest<SVGElement>('[data-note-index]');
          event.currentTarget.focus({ preventScroll: true });
          onSelect(hit ? Number(hit.dataset.noteIndex) : null, !!hit && event.shiftKey);
        })
      }
      onKeyDown={onKeyDown}
      onPointerDown={startDrag}
      onPointerMove={moveDrag}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onLostPointerCapture={finishDrag}
      onPointerLeave={(event) => {
        if (!drag.current?.started) finishDrag(event);
      }}
    />
  );
}

ScorePreview.defaultProps = {
  selection: undefined,
  onSelect: undefined,
  onBoxSelect: undefined,
  onKeyDown: undefined,
  describedBy: undefined,
};

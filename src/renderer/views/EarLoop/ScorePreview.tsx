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
import { SCORE_DURATIONS, ScoreMeter, ScoreNote, scoreMeasures } from '../../../earloop/score';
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
}: {
  score: ScoreNote[];
  meter: ScoreMeter | undefined;
  followEnd: boolean;
}): JSX.Element {
  const container = useRef<HTMLDivElement>(null);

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
          new StaveTie({ first_note: notes[index], last_note: notes[index + 1] })
            .setContext(context)
            .draw();
      });
    });

    if (followEnd) {
      const pane = element.closest('.el-score-pane');
      if (pane) pane.scrollTop = pane.scrollHeight;
    }

    return () => element.replaceChildren();
  }, [score, meter, followEnd]);

  const description = score
    .map(
      ({ pitch, duration }) =>
        `${pitch === null ? 'rest' : noteName(pitch)} ${SCORE_DURATIONS[duration]}`
    )
    .join(', ');

  return (
    <div
      className="el-score-preview"
      ref={container}
      role="img"
      aria-label={meter ? `${meter}/4 time, ${description}` : description || 'Blank staff'}
    />
  );
}

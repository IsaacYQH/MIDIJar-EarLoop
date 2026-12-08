import { noteName } from './model';
import { SCORE_TICKS, ScoreDuration, ScoreMeter, ScoreNote, scoreMeasures } from './score';

const XML_TYPES: Record<ScoreDuration, string> = {
  '16': '16th',
  '8': 'eighth',
  '8d': 'eighth',
  q: 'quarter',
  qd: 'quarter',
  h: 'half',
  hd: 'half',
  w: 'whole',
};

const XML_ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

function pitchXml(pitch: ScoreNote['pitch']) {
  if (pitch === null) return '<rest/>';
  const [step] = noteName(pitch);
  const alter = noteName(pitch).includes('♯') ? '<alter>1</alter>' : '';
  return `<pitch><step>${step}</step>${alter}<octave>${
    Math.floor(pitch / 12) - 1
  }</octave></pitch>`;
}

export function scoreMusicXml(
  score: ScoreNote[],
  meter: ScoreMeter,
  title: string,
  bpm?: number
): string {
  let incomingTie = false;
  const measures = scoreMeasures(score, meter).map((measure, index) => {
    const attributes =
      index === 0
        ? `<attributes><divisions>4</divisions><time><beats>${meter}</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>`
        : '';
    const tempo =
      index === 0 && bpm !== undefined
        ? `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${bpm}</per-minute></metronome></direction-type><sound tempo="${bpm}"/></direction>`
        : '';
    const notes = measure.map(({ pitch, duration, tie }) => {
      const types = [];
      if (incomingTie) types.push('stop');
      if (tie) types.push('start');
      incomingTie = !!tie;
      const ties = types.map((type) => `<tie type="${type}"/>`).join('');
      const tied = types.map((type) => `<tied type="${type}"/>`).join('');
      return [
        `<note>${pitchXml(pitch)}<duration>${SCORE_TICKS[duration]}</duration>`,
        ties,
        `<type>${XML_TYPES[duration]}</type>`,
        duration.endsWith('d') ? '<dot/>' : '',
        tied ? `<notations>${tied}</notations>` : '',
        '</note>',
      ].join('');
    });
    return `<measure number="${index + 1}">${attributes}${tempo}\n${notes.join('\n')}\n</measure>`;
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<score-partwise version="4.0">',
    `<work><work-title>${title.replace(
      /[&<>"']/g,
      (character) => XML_ENTITIES[character]
    )}</work-title></work>`,
    '<part-list><score-part id="P1"><part-name>EarLoop</part-name></score-part></part-list>',
    '<part id="P1">',
    ...measures,
    '</part>',
    '</score-partwise>',
  ].join('\n');
}

import React, { useEffect, useState } from 'react';
import {
  Button,
  Container,
  FormControlLabel,
  FormField,
  FormFieldset,
  Input,
  Select,
  Switch,
  Toolbar,
} from '@la-jarre-a-son/ui';
import { defaultTranscriptionSettings } from 'main/store/defaults';
import { Icon, NavButton, ScrollContainer } from 'renderer/components';
import { useSettings } from 'renderer/contexts/Settings';
import { isScoreBpm, isScoreMeter } from '../../../../earloop/score';

const meterOptions = [2, 3, 4].map((beats) => ({ value: String(beats), label: `${beats}/4` }));
const gridOptions = [
  { value: '4', label: 'Quarter Note' },
  { value: '8', label: 'Eighth Note' },
  { value: '16', label: 'Sixteenth Note' },
];

export default function TranscriptionSettings(): JSX.Element {
  const { settings, updateSetting, resetSettings } = useSettings();
  const { transcription } = settings;
  const [tempo, setTempo] = useState(String(transcription.defaultTempo));
  useEffect(() => setTempo(String(transcription.defaultTempo)), [transcription.defaultTempo]);
  const tempoIsValid = isScoreBpm(Number(tempo));

  return (
    <>
      <ScrollContainer pad="md">
        <Container size="md">
          <FormFieldset label="Transcription Practice">
            <FormField
              label="Default Tempo (BPM)"
              error={tempoIsValid ? null : 'Enter 20–300 BPM.'}
            >
              <Input
                type="number"
                min={20}
                max={300}
                step="any"
                value={tempo}
                onChange={setTempo}
                onBlur={() => {
                  const bpm = Number(tempo);
                  if (tempoIsValid && bpm !== transcription.defaultTempo)
                    updateSetting('transcription.defaultTempo', bpm);
                }}
              />
            </FormField>
            <FormField label="Default Time Signature">
              <Select
                options={meterOptions}
                value={String(transcription.defaultMeter)}
                onChange={(value) => {
                  const meter = Number(value);
                  if (isScoreMeter(meter)) updateSetting('transcription.defaultMeter', meter);
                }}
              />
            </FormField>
            <FormField label="Default Quantization">
              <Select
                options={gridOptions}
                value={String(transcription.quantization)}
                onChange={(value) => {
                  const grid = Number(value);
                  if (grid === 4 || grid === 8 || grid === 16)
                    updateSetting('transcription.quantization', grid);
                }}
              />
            </FormField>
            <FormControlLabel label="Merge Short Rests" reverse>
              <Switch
                checked={transcription.mergeShortRests}
                onChange={(value) => updateSetting('transcription.mergeShortRests', !!value)}
              />
            </FormControlLabel>
          </FormFieldset>
        </Container>
      </ScrollContainer>
      <Toolbar elevation={2} placement="bottom">
        <Button
          type="button"
          left={<Icon name="reset" />}
          onClick={async () => {
            await resetSettings('transcription');
            setTempo(String(defaultTranscriptionSettings.defaultTempo));
          }}
        >
          Reset to Defaults
        </Button>
        <NavButton to="/earloop" left={<Icon name="transcription" />}>
          Transcription Practice
        </NavButton>
      </Toolbar>
    </>
  );
}

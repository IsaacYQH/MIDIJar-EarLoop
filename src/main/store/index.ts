import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import Store from 'electron-store';

import { StoreType } from '../types/Store';

import { schema } from './schema';
import { defaults } from './defaults';
import migrations from './migrations';

// A one-time copy keeps existing routing/display choices without sharing mutable state.
const forkDirectory = path.join(app.getPath('appData'), 'MIDI Jar EarLoop');
const forkConfig = path.join(forkDirectory, 'config.json');
const originalConfig = path.join(app.getPath('appData'), 'midi-jar', 'config.json');
if (!fs.existsSync(forkConfig) && fs.existsSync(originalConfig)) {
  try {
    const copy = JSON.parse(fs.readFileSync(originalConfig, 'utf8'));
    if (copy.settings)
      copy.settings.server = {
        ...defaults.settings.server,
        ...copy.settings.server,
        enabled: false,
      };
    if (copy.settings)
      copy.settings.general = {
        ...defaults.settings.general,
        ...copy.settings.general,
        launchAtStartup: false,
      };
    if (copy.windowState) copy.windowState.path = '/';
    fs.mkdirSync(forkDirectory, { recursive: true });
    fs.writeFileSync(forkConfig, JSON.stringify(copy, null, 2), {
      mode: 0o600,
      flag: 'wx',
    });
  } catch (error) {
    console.warn('Could not import original settings; using fork defaults.');
  }
}

export const store = new Store<StoreType>({
  cwd: forkDirectory,
  schema,
  defaults,
  migrations,
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-ignore: Electron Store supports projectVersion but it's not typed
  projectVersion: '1.7.0', // Settings schema remains upstream 1.7.0; fork label is not a migration.
});

export { defaults };

import { AppApi, MidiApi, OsApi } from 'main/preload';

declare global {
  interface Window {
    earloop: import('../earloop/api').EarLoopAPI;
    os: typeof OsApi;
    midi: typeof MidiApi;
    app: typeof AppApi;
  }
}

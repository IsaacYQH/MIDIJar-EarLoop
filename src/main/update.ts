import { UpdateInfo } from './types';

// This personal fork must never be replaced by an upstream release without EarLoop.
export async function checkUpdates(_minVersion?: string | null): Promise<UpdateInfo | null> {
  return null;
}

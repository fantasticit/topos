import path from 'node:path';
import type { DocStore } from '@topos/core';
export interface BrowserSettings {
  revision: number;
  executable: string;
}
export function createBrowserSettings(docs: DocStore) {
  const read = async (): Promise<BrowserSettings> => {
    const raw = await docs.read('settings.json');
    if (raw === null) {
      return { revision: 0, executable: '' };
    }
    const value = JSON.parse(raw) as BrowserSettings;
    if (!Number.isSafeInteger(value.revision) || typeof value.executable !== 'string') {
      throw new Error('BROWSER_SETTINGS_INVALID');
    }
    return value;
  };
  return {
    read,
    async save(params: Record<string, unknown>, signal?: AbortSignal) {
      if (!docs.runExclusive) {
        throw new Error('BROWSER_LOCK_UNAVAILABLE');
      }
      return docs.runExclusive('settings.json', async () => {
        const value = await read();
        if (value.revision !== params.expectedRevision) {
          throw new Error('BROWSER_SETTINGS_CONFLICT');
        }
        if (
          typeof params.executable !== 'string' ||
          params.executable.length > 4096 ||
          !path.isAbsolute(params.executable)
        ) {
          throw new Error('BROWSER_EXECUTABLE_INVALID');
        }
        signal?.throwIfAborted();
        const next = { revision: value.revision + 1, executable: params.executable };
        await docs.write('settings.json', JSON.stringify(next));
        return next;
      });
    },
  };
}

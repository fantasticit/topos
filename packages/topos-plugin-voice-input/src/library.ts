import { randomUUID } from 'node:crypto';
import type { DocStore } from '@topos/core';

export interface VoiceLibrary {
  revision: number;
  historyEpoch: number;
  historyEnabled: boolean;
  terms: { id: string; term: string }[];
  history: { id: string; text: string; createdAt: number }[];
}
const KEY = 'library.json';
export function createVoiceLibrary(docs: DocStore) {
  const read = async (): Promise<VoiceLibrary> => {
    const raw = await docs.read(KEY);
    if (raw === null) {
      return { revision: 0, historyEpoch: 0, historyEnabled: false, terms: [], history: [] };
    }
    const value = JSON.parse(raw) as VoiceLibrary;
    if (
      !Number.isSafeInteger(value.revision) ||
      !Array.isArray(value.terms) ||
      !Array.isArray(value.history) ||
      typeof value.historyEnabled !== 'boolean'
    ) {
      throw new Error('VOICE_LIBRARY_INVALID');
    }
    return value;
  };
  const mutate = async (change: (value: VoiceLibrary) => void) => {
    if (!docs.runExclusive) {
      throw new Error('VOICE_LOCK_UNAVAILABLE');
    }
    return docs.runExclusive(KEY, async () => {
      const value = await read();
      change(value);
      value.revision++;
      await docs.write(KEY, JSON.stringify(value));
      return value;
    });
  };
  return {
    read,
    async update(params: Record<string, unknown>, signal?: AbortSignal) {
      return mutate((value) => {
        signal?.throwIfAborted();
        if (params.expectedRevision !== value.revision) {
          throw new Error('VOICE_LIBRARY_CONFLICT');
        }
        if (params.operation === 'add-term') {
          const term = params.term;
          if (
            typeof term !== 'string' ||
            !term.trim() ||
            term.length > 200 ||
            value.terms.length >= 1000
          ) {
            throw new Error('VOICE_TERM_INVALID');
          }
          if (!value.terms.some((entry) => entry.term === term.trim())) {
            value.terms.push({ id: randomUUID(), term: term.trim() });
          }
        } else if (params.operation === 'delete-term') {
          value.terms = value.terms.filter((entry) => entry.id !== params.id);
        } else if (params.operation === 'clear-history') {
          value.history = [];
          value.historyEpoch++;
        } else if (params.operation === 'set-history' && typeof params.enabled === 'boolean') {
          value.historyEnabled = params.enabled;
          value.historyEpoch++;
          if (!params.enabled) {
            value.history = [];
          }
        } else {
          throw new Error('VOICE_LIBRARY_OPERATION_INVALID');
        }
      });
    },
    async append(text: string, epoch: number) {
      return mutate((value) => {
        if (!value.historyEnabled || value.historyEpoch !== epoch) {
          return;
        }
        value.history.unshift({ id: randomUUID(), text, createdAt: Date.now() });
        value.history = value.history.slice(0, 100);
      });
    },
  };
}

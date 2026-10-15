import type { DocKey, DocStore } from '@topos/core';

export const MEMORY_SETTINGS_KEY = 'plugin-settings/memory.json' as DocKey;

export interface MemorySettings {
  readonly version: 1;
  readonly proposalFormation: boolean;
}

export const DEFAULT_MEMORY_SETTINGS: MemorySettings = Object.freeze({
  version: 1,
  proposalFormation: false,
});

export function decodeMemorySettings(value: unknown): MemorySettings | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const row = value as Readonly<Record<string, unknown>>;
  return row.version === 1 && typeof row.proposalFormation === 'boolean'
    ? { version: 1, proposalFormation: row.proposalFormation }
    : null;
}

export async function readMemorySettings(docs: Pick<DocStore, 'read'>): Promise<MemorySettings> {
  const raw = await docs.read(MEMORY_SETTINGS_KEY);
  if (raw === null) {
    return DEFAULT_MEMORY_SETTINGS;
  }
  try {
    return decodeMemorySettings(JSON.parse(raw)) ?? DEFAULT_MEMORY_SETTINGS;
  } catch {
    return DEFAULT_MEMORY_SETTINGS;
  }
}

export async function writeMemorySettings(
  docs: Pick<DocStore, 'write'>,
  proposalFormation: boolean,
): Promise<MemorySettings> {
  const settings: MemorySettings = { version: 1, proposalFormation };
  await docs.write(MEMORY_SETTINGS_KEY, `${JSON.stringify(settings, null, 2)}\n`);
  return settings;
}

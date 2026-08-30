import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext } from '@topos/core';
import { expect, it } from 'vitest';
import {
  memoryControlTarget,
  proposalSettings,
  requiredString,
  optionalString,
} from '@/node/control-adapter';

it('控制适配拒绝缺少事实，设置由自有配置优先且不静默丢失写入', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-memory-adapter-'));
  const process = createProcessContext({ home });
  try {
    for (const host of [undefined, null, {}, { userId: 1 }]) {
      expect(() => memoryControlTarget({ process, adapters: { host } })).toThrow();
    }
    const bare = { process, adapters: { host: { userId: 'local' } } };
    expect(() => memoryControlTarget(bare).workspaceOf('one')).toThrow();
    expect(await proposalSettings(bare, 'proposal-settings', {})).toEqual({
      memoryProposals: false,
    });
    const own = {
      process,
      adapters: {
        host: {
          userId: 'local',
          configuration: async (namespace: string) => ({
            memoryProposals: namespace === 'desktop',
          }),
        },
      },
    };
    expect(await proposalSettings(own, 'proposal-settings', {})).toEqual({
      memoryProposals: false,
    });
    await expect(
      proposalSettings(bare, 'set-proposal-settings', { enabled: 'yes' }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(
      proposalSettings(bare, 'set-proposal-settings', { enabled: true }),
    ).rejects.toMatchObject({ code: 'PLUGIN_ADAPTER_MISSING' });
    expect(requiredString({ value: 'valid' }, 'value')).toBe('valid');
    expect(optionalString({}, 'value')).toBeUndefined();
    expect(optionalString({ value: 'valid' }, 'value')).toBe('valid');
    for (const value of [null, 3, '', ' ']) {
      expect(() => requiredString({ value }, 'value')).toThrow();
    }
  } finally {
    process.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { runAppThemeControl } from '@/control';

describe('外观插件配置控制面', () => {
  it('兼容已有外观并只合并本次字段，写入完成后才返回', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-theme-control-'));
    const process = createProcessContext({ home });
    let desktop: Readonly<Record<string, unknown>> = {
      appearance: { scheme: 'dark', font: 'serif', typeSize: 16 },
    };
    const writes: unknown[] = [];
    const context = {
      process,
      adapters: {
        host: {
          configuration: async (namespace: string) =>
            namespace === 'desktop' ? desktop : undefined,
          updateConfiguration: async (
            namespace: string,
            patch: Readonly<Record<string, unknown>>,
          ) => {
            await Promise.resolve();
            writes.push(namespace);
            desktop = { ...desktop, ...patch };
          },
        },
      },
    };
    try {
      expect(await runAppThemeControl(context, 'appearance-read', {})).toEqual(desktop.appearance);
      expect(await runAppThemeControl(context, 'appearance-write', { typeSize: 20 })).toEqual({
        scheme: 'dark',
        font: 'serif',
        typeSize: 20,
      });
      expect(writes).toEqual(['desktop']);
      expect(await runAppThemeControl(context, 'appearance-read', {})).toEqual({
        scheme: 'dark',
        font: 'serif',
        typeSize: 20,
      });
    } finally {
      process.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});

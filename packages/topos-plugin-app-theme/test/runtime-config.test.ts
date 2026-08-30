import { mkdtemp, mkdir, rm, truncate, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@topos/core';
import { describe, expect, it } from 'vitest';
import { appThemeRuntimeConfig } from '@/builtin-plugin';
import { MAX_HERO_BYTES } from '@/store';

describe('主题运行配置', () => {
  it('壁纸按内容识别，拒绝过大与越界文件，并传递运行中止信号', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-theme-runtime-'));
    const process = createProcessContext({ home });
    const workspace = await openWorkspaceContext(process, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: true,
    });
    const session = openSessionContext(workspace, { sessionId: 'session' });
    const run = beginRun(session, { runId: 'run' });
    try {
      const configuration = appThemeRuntimeConfig({
        run,
        config: {
          modelName: 'test',
          deploymentMode: 'workspace-write',
          requiredEnforcement: 'full',
          ask: async () => ({ outcome: 'cancelled' }),
        },
        services: {
          hostKind: 'desktop',
          updateConfiguration: async () => undefined,
          daemonHealth: () => ({
            state: 'running',
            reason: 'healthy',
            supervision: 'platform',
            lastScheduledEpochMs: 1,
            pid: 1,
          }),
        },
      });
      expect(configuration?.signal).toBe(run.signal);
      const hero = configuration?.hero;
      if (hero === undefined) {
        throw new Error('主题壁纸能力未安装。');
      }
      await mkdir(workspace.scope.root, { recursive: true });
      const bytes = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
      await writeFile(path.join(workspace.scope.root, 'hero.bin'), bytes);
      expect(await hero('hero.bin')).toEqual({ bytes, mediaType: 'image/png' });
      await writeFile(path.join(workspace.scope.root, 'text.png'), 'plain text');
      expect(await hero('text.png')).toBeUndefined();
      await truncate(path.join(workspace.scope.root, 'hero.bin'), MAX_HERO_BYTES + 1);
      await expect(hero('hero.bin')).rejects.toThrow();
      await expect(hero('../outside.png')).rejects.toThrow();
    } finally {
      run.dispose();
      session.dispose();
      workspace.dispose();
      process.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});

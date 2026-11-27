import { mkdtemp, rm, realpath, rename, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import {
  createPluginProcessAccessProvider,
  type PluginProcessAccessProvider,
  type ProcessExit,
} from '@topos/plugin-node-api';
import { createPluginProcessTasks, processTaskRoot } from '@/plugin-process-tasks.js';
import type { ToposHost } from '@/host.js';
let provider: PluginProcessAccessProvider;
vi.mock('@/host-process-policy-wire.js', () => ({
  hostPluginProcessAccessProvider: () => provider,
}));
const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((p) => rm(p, { recursive: true, force: true })));
});
it('附件只解析当前工作区引用，关闭后释放句柄与路径绑定', async () => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'topos-scope-')));
  homes.push(root);
  let drain: (() => Promise<void>) | undefined;
  const plugin = { id: 'fixture.execution', version: '1.0.0', generation: 1 };
  const host = {
    userId: 'local',
    workspaceOf: async (id: string) => {
      if (id !== 'allowed') {
        throw new Error('denied');
      }
      return { scope: { root } };
    },
    pluginContributions: {
      generationState: () => 'active',
      onDrain: (listener: (p: typeof plugin) => Promise<void>) => {
        drain = () => listener(plugin);
        return () => undefined;
      },
    },
  } as unknown as ToposHost;
  let finish!: (exit: ProcessExit) => void;
  let scopeId = '';
  const stop = vi.fn(async () => {
    finish({ code: 0 });
  });
  provider = createPluginProcessAccessProvider({
    workspaceRootOf: (scope) => processTaskRoot(host, scope.id),
    launcher: async ({ resolveWorkspaceCwd, scope }) => {
      scopeId = scope.assertActive().id;
      expect(await resolveWorkspaceCwd!()).toBe(root);
      return {
        exited: new Promise<ProcessExit>((resolve) => {
          finish = resolve;
        }),
        write: async () => undefined,
        end() {},
        stop,
      };
    },
  });
  const tasks = createPluginProcessTasks(host, plugin);
  await expect(tasks.open({ workspaceId: 'denied', operationId: 'x' })).rejects.toThrow();
  const attachment = await tasks.open({ workspaceId: 'allowed', operationId: 'x' });
  const launch = {
    requestId: 'a',
    executableId: 'b',
    args: [],
    inheritEnvKeys: [],
    cwdKind: 'workspace' as const,
    cwdReference: attachment.processes.workspaceCwd,
    network: false,
    gui: false,
    signals: ['terminate' as const],
    readyDeadlineMs: 1000,
    health: 'process' as const,
    restart: { maxAttempts: 0, windowMs: 60000 },
    stdout: () => undefined,
    stderr: () => undefined,
  };
  await attachment.processes.launch(launch);
  await expect(
    attachment.processes.launch({ ...launch, cwdReference: { kind: 'workspace' } as never }),
  ).rejects.toThrow();
  await rename(root, `${root}-old`);
  homes.push(`${root}-old`);
  await mkdir(root);
  await expect(processTaskRoot(host, scopeId)).rejects.toThrow();
  await drain!();
  await attachment.close();
  expect(stop).toHaveBeenCalledOnce();
  await expect(processTaskRoot(host, scopeId)).rejects.toThrow();
});

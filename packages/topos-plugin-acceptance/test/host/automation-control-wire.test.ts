/**
 * 自动化控制面必须由真实插件目录经 `plugin.call` 接入。宿主不能保留同名专用路由，
 * 否则插件停用、替换或独立演进时，界面仍会误打到宿主里的另一份实现。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { provideAutomationScheduler } from '@topos/plugin-automation/node/host-state';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';

import { withHost as platformWithHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(new Set(['@topos/plugin-automation']));
}, 30_000);

afterAll(async () => {
  await plugins.dispose();
});

type TestHostOptions = NonNullable<Parameters<typeof platformWithHost>[1]>;

function withHost<T>(
  run: (host: ToposHost, home: string) => Promise<T>,
  options: TestHostOptions = {},
): Promise<T> {
  return platformWithHost(run, {
    ...options,
    pluginCatalog: plugins.host.catalog,
    pluginContributions: plugins.host.registry,
  });
}

function ownerId(): string {
  const owner = plugins.host.catalog.find((entry) =>
    entry.manifest.declares.controls.includes('automation.list'),
  );
  if (owner === undefined) {
    throw new Error('自动化 control 未进入真实插件目录。');
  }
  return owner.manifest.id;
}

function call(host: ToposHost, method: string, params: Record<string, unknown> = {}) {
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: method,
    method: 'plugin.call',
    params: { pluginId: ownerId(), method, params },
  });
}

const TASK = {
  taskId: 'wire-task',
  name: '装配验收任务',
  enabled: true,
  workspaceId: 'w1',
  prompt: '汇总进展。',
  approvedMode: 'workspace-write',
  timeZone: 'UTC',
  graceSeconds: 300,
  effectiveRange: { fromDate: null, untilDate: null },
  trigger: { kind: 'once', atEpochMs: 4_102_444_800_000 },
} as const;

describe('自动化插件控制面装配', () => {
  it('保存、读取与列出只经真实插件 control 完成，宿主不再暴露旧路由', async () => {
    await withHost(async (host) => {
      const saved = await call(host, 'automation.save', { task: TASK });
      const read = await call(host, 'automation.read', { taskId: TASK.taskId });
      const listed = await call(host, 'automation.list');
      const legacy = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 'legacy',
        method: 'automation.list',
        params: {},
      });

      expect(saved).toMatchObject({ result: { task: { task: TASK } } });
      expect(read).toMatchObject({ result: { task: { task: TASK } } });
      expect(listed).toMatchObject({ result: { tasks: [{ task: TASK }] } });
      expect(legacy).toMatchObject({ error: { code: -32601 } });
    });
  });

  it('插件 control 从标准上下文取得同一进程的后台服务状态', async () => {
    await withHost(async (host) => {
      const revoke = provideAutomationScheduler(host, () => ({
        state: 'running',
        detail: '后台服务运行正常。',
      }));
      const running = await call(host, 'automation.list');
      revoke();
      const unavailable = await call(host, 'automation.list');

      expect(running).toMatchObject({ result: { scheduler: { state: 'running' } } });
      expect(unavailable).toMatchObject({ result: { scheduler: { state: 'unavailable' } } });
    });
  });
});

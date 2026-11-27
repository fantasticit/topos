import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createProcessContext } from '@topos/core';
import { configurationControl } from '@/node/configuration-control.js';
import { bindingTarget } from '@/node/binding-target.js';
import { automationStoreFor } from '@/node/host-state.js';
import type { AutomationTask } from '@/index.js';
const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((p) => rm(p, { recursive: true, force: true })));
});
async function fixture() {
  const home = await mkdtemp(path.join(tmpdir(), 'topos-config-'));
  homes.push(home);
  const runtime = createProcessContext({ home });
  return { home, runtime, userId: 'local', workspace: { rootOf: async () => home } };
}
function task(taskId: string): AutomationTask {
  return {
    taskId,
    name: '本机检查',
    workspaceId: 'w',
    enabled: true,
    prompt: '检查资料',
    approvedMode: 'read-only',
    networkRead: false,
    timeZone: 'UTC',
    graceSeconds: 300,
    effectiveRange: { fromDate: null, untilDate: null },
    trigger: { kind: 'once', atEpochMs: 1 },
  };
}
it('事件草稿始终未连接，不能保存可运行配置且不提供接收地址', async () => {
  const c = await fixture();
  const p = { workspaceId: 'w', id: 'events', events: ['local-event'], expectedRevision: 0 };
  await expect(
    configurationControl(c as never, 'automation.webhook-draft.save', { ...p, enabled: true }),
  ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  await configurationControl(c as never, 'automation.webhook-draft.save', p);
  expect(await configurationControl(c as never, 'automation.webhook-draft.read', p)).toMatchObject({
    state: 'unconnected',
    endpoint: null,
    document: { value: { value: { events: ['local-event'] } } },
  });
});
it('模板实例独立且默认停用，模板更新不会覆写实例', async () => {
  const c = await fixture();
  const p = { workspaceId: 'w', id: 'template', task: task('template'), expectedRevision: 0 };
  await configurationControl(c as never, 'automation.template.save', p);
  const input = { workspaceId: 'w', id: 'template', taskId: 'created', expectedRevision: 1 };
  await configurationControl(c as never, 'automation.template.instantiate', input);
  await configurationControl(c as never, 'automation.template.save', {
    ...p,
    expectedRevision: 1,
    task: { ...p.task, prompt: '新模板' },
  });
  const stored = await automationStoreFor({ process: c.runtime, userId: c.userId }).readTask(
    'created',
  );
  expect(stored).toMatchObject({ enabled: false, prompt: '检查资料' });
  await expect(
    configurationControl(c as never, 'automation.template.instantiate', input),
  ).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
});
it('归档或失去访问的绑定目标暂停自动化，不创建替代任务', async () => {
  const c = await fixture();
  const t = { ...task('bound'), binding: { kind: 'existing' as const, sessionId: 'target' } };
  const store = automationStoreFor({ process: c.runtime, userId: c.userId });
  await store.createTask(t);
  await expect(
    bindingTarget({ ...c, sessions: { exists: async () => false } } as never, t, 'replacement'),
  ).rejects.toMatchObject({ code: 'BINDING_TARGET_UNAVAILABLE' });
  expect((await store.readTask(t.taskId))?.enabled).toBe(false);
});

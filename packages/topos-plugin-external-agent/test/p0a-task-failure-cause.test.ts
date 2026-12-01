/**
 * 任务失败把结构化类别写进任务（`failureCause`），任务卡据此选恢复提示：执行器交回的类别照存，
 * 平台拒绝启动从 `error.code`（沿 `cause` 链）读出；成功的一轮清掉上一轮的类别。
 */
import { expect, it } from 'vitest';

import type { ProviderAdapter } from '@/ports.js';
import { createExternalManager } from '@/task-manager.js';
import { managerFixture } from '@test/manager-fixture.js';

async function settle(run: ProviderAdapter['run']) {
  const fixture = managerFixture();
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { ...fixture.options.adapters, codex: { run } },
  });
  fixture.connect(manager.executor);
  try {
    const task = await manager.dispatch(fixture.request, async () => true);
    return await manager.wait(task.id, 'owner');
  } finally {
    await manager.dispose();
  }
}

it('执行器交回登录失效类别时随任务落盘', async () => {
  const settled = await settle(async () => ({
    status: 'failed',
    error: '示例失败',
    cause: 'signed-out',
  }));
  expect(settled).toMatchObject({ status: 'failed', failureCause: 'signed-out' });
});

it('启动时被平台以摘要不一致拒绝 → 程序已更新', async () => {
  const denial = Object.assign(new Error('process capability 拒绝启动：executable-mismatch'), {
    code: 'executable-mismatch',
  });
  const settled = await settle(async () => {
    throw new Error('示例包装', { cause: denial });
  });
  expect(settled).toMatchObject({ status: 'failed', failureCause: 'program-changed' });
});

it('说不出类别的失败不带类别', async () => {
  const settled = await settle(async () => ({ status: 'failed', error: '示例失败' }));
  expect(settled.status).toBe('failed');
  expect(settled).not.toHaveProperty('failureCause');
});

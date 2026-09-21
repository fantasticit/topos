import { expect, it } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import type { ProviderEvent } from '@/ports.js';
import { managerFixture } from '@test/manager-fixture.js';

it('执行器报告失败但未交回原因时，公共结算补齐持久错误和对话结果', async () => {
  const fixture = managerFixture();
  const emitted: ProviderEvent[] = [];
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { ...fixture.options.adapters, codex: { run: async () => ({ status: 'failed' }) } },
    notify(_task, event) {
      if (event) {
        emitted.push(event);
      }
    },
  });
  fixture.connect(manager.executor);
  try {
    const task = await manager.dispatch(
      { ...fixture.request, delivery: 'conversation' },
      async () => true,
    );
    const settled = await manager.wait(task.id, 'owner');
    expect(settled.status).toBe('failed');
    expect(settled.error?.length).toBeGreaterThan(0);
    expect(emitted).toContainEqual({ kind: 'error', message: settled.error });
    const inbox = await manager.inbox('owner', 'workspace');
    expect(JSON.stringify(inbox)).toContain(settled.error);
  } finally {
    await manager.dispose();
  }
});

/**
 * 用量上限登记的接线（切片 C4-1）：一轮经真实的任务执行收尾——因用量上限失败即登记该引擎（带程序报的
 * 重置时刻），同一引擎下一轮成功即清除；别的失败不登记。
 */
import { describe, expect, it } from 'vitest';

import type { ProviderAdapter, ProviderResult } from '@/ports.js';
import { createEngineUsageLimits } from '@/quota/usage-limits.js';
import { createExternalManager } from '@/task-manager.js';
import { managerFixture } from '@test/manager-fixture.js';

async function runTurns(results: readonly ProviderResult[]) {
  const fixture = managerFixture();
  const limits = createEngineUsageLimits({ now: () => 1_000 });
  const queue = [...results];
  const adapter: ProviderAdapter = {
    async run() {
      return queue.shift()!;
    },
  };
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { codex: adapter, claude: adapter },
    usageLimits: limits,
  });
  fixture.connect(manager.executor);
  const seen: (ReturnType<typeof limits.read> | undefined)[] = [];
  for (let index = 0; index < results.length; index++) {
    const task = await manager.dispatch(
      { ...fixture.request, sessionId: `external-${String(index)}`, inPlace: true },
      async () => true,
    );
    await manager.wait(task.id, 'owner');
    seen.push(limits.read('codex'));
  }
  return seen;
}

describe('用量上限登记接线', () => {
  it('因用量上限失败即登记（带重置时刻）；下一轮成功即清除', async () => {
    const seen = await runTurns([
      { status: 'failed', error: '示例失败', cause: 'usage-limit', resetsAt: 9_000 },
      { status: 'completed' },
    ]);
    expect(seen).toEqual([{ recordedAt: 1_000, resetsAt: 9_000 }, undefined]);
  });

  it('别的失败不登记', async () => {
    const seen = await runTurns([{ status: 'failed', error: '示例失败', cause: 'transport' }]);
    expect(seen).toEqual([undefined]);
  });
});

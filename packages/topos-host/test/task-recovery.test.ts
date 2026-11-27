import { expect, it } from 'vitest';
import { q1Fixture } from '@test/q1-fixture.js';
it('主动停止不列为异常恢复，未知供应商接收只能核对不能重放', async () => {
  const f = await q1Fixture();
  try {
    await f.log.append([{ type: 'run.model', runId: 'unsettled', model: 'local' }]);
    const result = await f.rpc('task.recovery.list');
    expect(result.items).toHaveLength(1);
    expect(result.items[0]!.canContinue).toBe(false);
    await expect(
      f.rpc('task.recovery.continue', {
        ...f.ref,
        runId: 'unsettled',
        expectedRevision: result.items[0]!.revision,
        requestId: 'resume',
      }),
    ).rejects.toBeDefined();
    await f.log.append([
      {
        type: 'run.settled',
        runId: 'unsettled',
        status: 'interrupted',
        interruptedBy: '用户手动停止',
        usage: {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          turns: 0,
          wallMs: 0,
        },
        steps: 0,
      },
    ]);
    expect((await f.rpc('task.recovery.list')).items).toEqual([]);
  } finally {
    await f.dispose();
  }
});
it('候选读取不写入运行或输入', async () => {
  const f = await q1Fixture();
  try {
    const before = await f.log.records();
    await f.rpc('task.recovery.list');
    expect(await f.log.records()).toEqual(before);
  } finally {
    await f.dispose();
  }
});

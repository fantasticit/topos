import { expect, it } from 'vitest';
import { q1Fixture } from '@test/q1-fixture.js';
it('延期到期只改变分类，取回与完成从真实RPC贯通且不调用模型', async () => {
  const f = await q1Fixture();
  try {
    const before = await f.log.records();
    await f.rpc('task.organize.patch', {
      ...f.ref,
      expectedRevision: 0,
      patch: { snooze: { kind: 'indefinite' } },
    });
    expect((await f.rpc('task.attention.snapshot')).items[0]!.section).toBe('snoozed');
    await f.rpc('task.inbox.wake', f.ref);
    expect((await f.rpc('task.attention.snapshot')).items[0]!.section).toBe('attention');
    await f.rpc('task.inbox.complete', f.ref);
    expect((await f.rpc('task.attention.snapshot')).items[0]!.section).toBe('archived');
    expect(await f.log.records()).toEqual(before);
  } finally {
    await f.dispose();
  }
});

it('已有错误可延期，只有新增错误才提前唤回，读取不启动运行', async () => {
  const f = await q1Fixture();
  const terminal = (runId: string) => ({
    type: 'run.settled' as const,
    runId,
    status: 'error' as const,
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      turns: 0,
      wallMs: 0,
    },
    steps: 0,
  });
  try {
    await f.log.append([terminal('old-error')]);
    await f.rpc('task.organize.patch', {
      ...f.ref,
      expectedRevision: 0,
      patch: { snooze: { kind: 'indefinite' } },
    });
    expect((await f.rpc('task.attention.snapshot')).items[0]!.section).toBe('snoozed');
    await f.log.append([terminal('new-error')]);
    const before = await f.log.records();
    const attention = (await f.rpc('task.attention.snapshot')).items[0]!;
    expect(attention.section).toBe('attention');
    expect(attention.snooze).toBeNull();
    expect(await f.log.records()).toEqual(before);
  } finally {
    await f.dispose();
  }
});

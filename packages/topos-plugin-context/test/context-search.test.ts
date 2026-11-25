import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeLoopFixture, type LoopFixture } from '@topos/core/testing';
import { createContextSearchTool } from '@/context-search';
import { createSessionRecordedLocators, createBlobReadTool } from '@/blob-read';
import { historicalFactsOf, prepareRawSummary } from '@/raw-summary';
import { createFakeModelClient } from './compaction-support';
import { sourceRefOf } from '@topos/core/extension';
let f: LoopFixture | undefined;
afterEach(async () => f?.cleanup());
describe('历史发现的授权与引用', () => {
  it('私有快照的发现和持久授权均不跨受众，拒绝先于对象库访问', async () => {
    f = await makeLoopFixture([]);
    const target = f;
    await target.log.append([
      {
        type: 'extension',
        extType: 'fixture.private',
        payload: {},
        modelProjection: {
          version: 1,
          kind: 'operation',
          operation: {
            kind: 'slot',
            slot: 'fixture-private',
            role: 'user',
            audience: { runId: 'a' },
            content: [{ kind: 'text', text: '私有精确要求4937' }],
          },
        },
      },
    ]);
    const unauthorized = createContextSearchTool({
      log: target.log,
      blobs: target.toolContext.blobs,
      audience: { runId: 'b' },
    });
    const put = vi.spyOn(target.toolContext.blobs, 'put');
    const missing = JSON.parse(
      (await unauthorized.execute({ query: '4937' }, target.toolContext)).output,
    );
    expect(missing.hits).toEqual([]);
    expect(put).not.toHaveBeenCalled();
    const allowed = createContextSearchTool({
      log: target.log,
      blobs: target.toolContext.blobs,
      audience: { runId: 'a' },
    });
    const found = JSON.parse((await allowed.execute({ query: '4937' }, target.toolContext)).output);
    expect(found.hits).toHaveLength(1);
    const locator = found.hits[0].archive.locator;
    expect(await createSessionRecordedLocators(target.log, { runId: 'a' }).has(locator)).toBe(true);
    expect(await createSessionRecordedLocators(target.log, { runId: 'b' }).has(locator)).toBe(
      false,
    );
    expect(await createSessionRecordedLocators(target.log).has(locator)).toBe(false);
    const get = vi.spyOn(target.toolContext.blobs, 'get');
    const read = createBlobReadTool({
      locators: createSessionRecordedLocators(target.log, { runId: 'b' }),
    });
    expect((await read.execute({ locator }, target.toolContext)).ok).toBe(false);
    expect(get).not.toHaveBeenCalled();
  });
  it('已有完整工具引用直接复用，不另存预览冒充原件', async () => {
    f = await makeLoopFixture([]);
    const target = f;
    const archive = await target.toolContext.blobs.put(
      new TextEncoder().encode('真正完整的中段4661'),
    );
    await target.log.append([
      { type: 'assistant.message', toolCalls: [{ callId: 'a', name: 'read' }] },
      { type: 'tool.result', callId: 'a', name: 'read', output: '摘要预览', ...archive },
      { type: 'assistant.message', text: '结束' },
    ]);
    const tool = createContextSearchTool({ log: target.log, blobs: target.toolContext.blobs });
    const put = vi.spyOn(target.toolContext.blobs, 'put');
    const found = JSON.parse(
      (await tool.execute({ query: '', sourceSeq: 2 }, target.toolContext)).output,
    );
    expect(found.hits[0].archive).toEqual(archive);
    expect(put).not.toHaveBeenCalled();
  });
});
describe('原始单层摘要', () => {
  it('空白、活动状态字段或自由格式均拒收', () => {
    expect(historicalFactsOf('')).toBeUndefined();
    expect(
      historicalFactsOf(
        JSON.stringify({
          historicalGoal: '历史',
          decisions: [],
          observations: [],
          assumptions: [],
          currentTodo: ['重复执行'],
        }),
      ),
    ).toBeUndefined();
  });
  it('只从原始日志快照生成，旧摘要边界不能混入原始事实', async () => {
    f = await makeLoopFixture([]);
    const target = f;
    await target.log.append([
      {
        type: 'extension',
        extType: 'fixture.old',
        payload: {},
        modelProjection: {
          version: 1,
          kind: 'operation',
          operation: {
            kind: 'replace',
            role: 'user',
            replacesThroughSeq: 0,
            content: [{ kind: 'text', text: '旧摘要中的待办' }],
          },
        },
      },
    ]);
    const llm = createFakeModelClient();
    await expect(
      prepareRawSummary({
        records: await target.log.records(),
        sources: [sourceRefOf((await target.log.records())[0]!)],
        blobs: target.toolContext.blobs,
        llm,
        model: 'fixture',
        inputBudget: 1000,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow();
    expect(llm.calls).toHaveLength(0);
  });
});

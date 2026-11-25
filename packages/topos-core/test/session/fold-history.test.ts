import { afterEach, describe, expect, it } from 'vitest';
import { makeLoopFixture, type LoopFixture } from '@/testing/loop-fixture';
import { foldHistoricalUsers, foldHistoricalSegments } from '@/session/fold-history';
import { forkSession } from '@/session/log';
import { deriveMessages } from '@/session/derive';
import { estimateContextTokens } from '@/model/context-tokens';
import { sourceRefOf } from '@/session/view-commit';
import { visibilityOf } from '@/session/visibility';

let fixture: LoopFixture | undefined;
afterEach(async () => fixture?.cleanup());
const estimate = (messages: Parameters<typeof estimateContextTokens>[0]) =>
  estimateContextTokens(messages).estimatedTokens;
const original = `${'a'.repeat(9000)}中段要求：保留价格单位与精确值123.45。${'z'.repeat(9000)}`;
async function seed() {
  fixture = await makeLoopFixture([]);
  await fixture.log.append([
    { type: 'user.message', text: original },
    { type: 'assistant.message', text: '已处理旧要求' },
    { type: 'user.message', text: '纠正：价格为125.60。' },
    { type: 'assistant.message', toolCalls: [{ callId: 'pending', name: 'read' }] },
    { type: 'tool.result', callId: 'pending', name: 'read', output: 'result' },
  ]);
  return fixture;
}
describe('机械用户折叠', () => {
  it('旧中段完整存储，纠正和跨工具当前交互不动，恢复可逐字重建', async () => {
    const f = await seed();
    const result = await foldHistoricalUsers({
      log: f.log,
      blobs: f.toolContext.blobs,
      budget: 1500,
      estimate,
    });
    expect(result.committed).toBe(1);
    const records = await f.log.records();
    const commit = records.at(-1)!.value;
    if (commit.type !== 'session.view-commit' || commit.edits[0]?.kind !== 'user') {
      throw Error('missing commit');
    }
    expect(
      new TextDecoder().decode(await f.toolContext.blobs.get(commit.edits[0].archive.locator)),
    ).toBe(original);
    const history = deriveMessages(f.log.sessionId, records);
    expect(history.messages[0]?.role).toBe('user');
    expect(history.messages[0]?.content).not.toEqual([{ kind: 'text', text: original }]);
    expect(history.messages[2]?.content).toEqual([{ kind: 'text', text: '纠正：价格为125.60。' }]);
    await f.log.append([
      {
        type: 'session.view-commit',
        version: 1,
        sourceSessionId: f.log.sessionId,
        baseThroughSeq: records.at(-1)!.seq,
        edits: [{ kind: 'restore', sources: [sourceRefOf(records[0]!)] }],
      },
    ]);
    const restored = deriveMessages(f.log.sessionId, await f.log.records());
    expect(restored.messages[0]?.content).toEqual([{ kind: 'text', text: original }]);
    expect(visibilityOf(sourceRefOf(records[0]!), restored).representation).toBe('equivalent');
  });
  it('没有闭合历史时整个当前交互不被折叠', async () => {
    const f = await makeLoopFixture([]);
    fixture = f;
    await f.log.append([
      { type: 'user.message', text: original },
      { type: 'assistant.message', toolCalls: [{ callId: 'a', name: 'read' }] },
      { type: 'tool.result', callId: 'a', name: 'read', output: 'x' },
      { type: 'user.message', text: original },
    ]);
    const result = await foldHistoricalUsers({
      log: f.log,
      blobs: f.toolContext.blobs,
      budget: 100,
      estimate,
    });
    expect(result.committed).toBe(0);
    expect(await f.log.lastSeq()).toBe(4);
  });
  it('存储期间的新尾部导致整批失效，不隐藏任何新输入', async () => {
    const f = await seed();
    const blobs = {
      ...f.toolContext.blobs,
      put: async (bytes: Uint8Array) => {
        await f.log.append([{ type: 'user.message', text: '新到达要求' }]);
        return f.toolContext.blobs.put(bytes);
      },
    };
    const result = await foldHistoricalUsers({ log: f.log, blobs, budget: 100, estimate });
    expect(result.stale).toBe(true);
    expect(deriveMessages(f.log.sessionId, await f.log.records()).messages[0]?.content).toEqual([
      { kind: 'text', text: original },
    ]);
  });
  it('片段折叠不纳入用户正文，也不留下孤儿工具结果', async () => {
    const f = await makeLoopFixture([]);
    fixture = f;
    await f.log.append([
      { type: 'user.message', text: '原要求' },
      { type: 'assistant.message', toolCalls: [{ callId: 'a', name: 'write' }] },
      { type: 'tool.result', callId: 'a', name: 'write', output: 'x'.repeat(8000) },
      { type: 'assistant.message', text: '已执行一次' },
      { type: 'user.message', text: '继续' },
    ]);
    expect(
      (
        await foldHistoricalSegments({
          log: f.log,
          blobs: f.toolContext.blobs,
          budget: 1000,
          estimate,
        })
      ).committed,
    ).toBe(1);
    const history = deriveMessages(f.log.sessionId, await f.log.records());
    expect(history.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(history.messages.flatMap((m) => m.content).some((b) => b.kind === 'tool_result')).toBe(
      false,
    );
  });
});

it('机械用户收据在派生中重绑并仍能严格重放', async () => {
  const f = await seed();
  await foldHistoricalUsers({ log: f.log, blobs: f.toolContext.blobs, budget: 1500, estimate });
  const child = await forkSession({ source: f.log, sessionId: 'child' });
  const history = deriveMessages(child.sessionId, await child.records());
  expect(history.messages[0]?.role).toBe('user');
  expect(history.sourceVisibility?.get(2)?.representation).toBe('partial');
  expect(history.messages[2]?.content).toEqual([{ kind: 'text', text: '纠正：价格为125.60。' }]);
});

it('无净收益的历史片段不会提交', async () => {
  fixture = await makeLoopFixture([]);
  const target = fixture;
  await target.log.append([
    { type: 'user.message', text: '旧要求' },
    { type: 'assistant.message', text: '短结论' },
    { type: 'user.message', text: '当前' },
  ]);
  const { commitViewEdits } = await import('@/session/fold-history');
  const { segmentReceiptOf } = await import('@/session/source-receipts');
  const records = await target.log.records();
  const sources = [sourceRefOf(records[1]!)];
  const archive = { locator: 'tiny', bytes: 1 };
  const result = await commitViewEdits(
    { log: target.log, blobs: target.toolContext.blobs, budget: 1, estimate },
    records,
    [{ kind: 'segment', sources, archive, text: segmentReceiptOf(sources, archive) }],
  );
  expect(result.committed).toBe(0);
  expect(await target.log.lastSeq()).toBe(3);
});

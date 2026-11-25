import { afterEach, describe, expect, it, vi } from 'vitest';
import { AGENT_PRE_STEP, openSessionLog, type SessionEvent } from '@topos/core';
import { replaceHistoricalToolOutputs } from '@topos/core/extension';
import { makeLoopFixture, type LoopFixture } from '@topos/core/testing';

import { createBlobReadTool, createSessionRecordedLocators } from '@/blob-read';
import { attachAutoCompaction } from '@/auto-compact';
import { estimateContextTokens } from '@/estimate';

let fixture: LoopFixture | undefined;
afterEach(async () => fixture?.cleanup());
const full = '原始记录😀'.repeat(4000);

async function seed() {
  fixture = await makeLoopFixture([]);
  await fixture.log.append([
    { type: 'user.message', text: '原始约束' },
    { type: 'assistant.message', toolCalls: [{ callId: 'old', name: 'read' }] },
    { type: 'tool.result', callId: 'old', name: 'read', output: full },
    ...Array.from({ length: 12 }, (_, index): SessionEvent => ({
      type: 'user.message',
      text: `现场${index}`,
    })),
  ]);
  return fixture;
}

describe('历史收据的恢复与压缩顺序', () => {
  it('重启后由日志授权 blob_read，分页恢复已记录正文', async () => {
    const f = await seed();
    await replaceHistoricalToolOutputs({
      log: f.log,
      blobs: f.toolContext.blobs,
      budget: 2000,
      estimate: (messages) => estimateContextTokens(messages).estimatedTokens,
    });
    const event = (await f.records()).find(
      (value) => value.type === 'session.tool-output-receipts',
    );
    expect(event?.receipts).toHaveLength(1);
    const receipt = event!.receipts[0]!;
    const reopened = openSessionLog({ store: f.log.store, sessionId: f.log.sessionId });
    const tool = createBlobReadTool({ locators: createSessionRecordedLocators(reopened) });
    const result = await tool.execute(
      { locator: receipt.locator, offset: 0, length: 100 },
      f.toolContext,
    );
    expect(result.ok).toBe(true);
    expect(result.locator).toBe(receipt.locator);
    expect(result.bytes).toBe(new TextEncoder().encode(full).byteLength);
    expect(result.output).toContain(full.slice(0, 10));
    const alien = await f.toolContext.blobs.put(new TextEncoder().encode('另一会话内容'));
    expect((await tool.execute({ locator: alien.locator }, f.toolContext)).ok).toBe(false);
  });

  it('先回收历史工具正文，降到既有阈值后不调用摘要模型，并重设缓存一次', async () => {
    const f = await seed();
    const rebase = vi.fn();
    const dispose = attachAutoCompaction({
      bus: f.registry.events,
      log: f.log,
      blobs: f.toolContext.blobs,
      llm: f.model,
      model: 'test-model',
      lifecycleId: 'history',
      limitTokens: 8192,
      onHistoryRewritten: rebase,
    });
    const payload = {
      runId: 'r',
      sessionId: f.log.sessionId,
      turnIndex: 0,
      stepIndex: 0,
      owesTools: false,
      claim: { inputs: [] },
    };
    try {
      await f.registry.events.run(AGENT_PRE_STEP, payload, async () => ({
        kind: 'proceed' as const,
        claim: payload.claim,
      }));
      expect(
        (await f.records()).filter((event) => event.type === 'session.tool-output-receipts'),
      ).toHaveLength(1);
      expect(f.transport.requests).toHaveLength(0);
      expect(rebase).toHaveBeenCalledTimes(1);
    } finally {
      dispose();
    }
  });
});

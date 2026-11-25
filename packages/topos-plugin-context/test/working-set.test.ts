import { afterEach, describe, expect, it } from 'vitest';
import { deriveMessages } from '@topos/core';
import {
  makeAgentFixture,
  type AgentFixture,
  makeLoopFixture,
  textStep,
  userInput,
  type LoopFixture,
} from '@topos/core/testing';
import {
  AGENT_PREPARE_CONTEXT,
  estimateContextTokens,
  foldHistoricalUsers,
  recoverUnavailableViews,
  visibilityOf,
  sourceRefOf,
} from '@topos/core/extension';
import { attachWorkingSet } from '@/working-set';
import { attachSpillPolicy } from '@/spill-policy';
import { createContextSearchTool } from '@/context-search';
import { createBlobReadTool, createSessionRecordedLocators } from '@/blob-read';
import { createFakeModelClient } from './compaction-support';
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
let f: LoopFixture | undefined;
let a: AgentFixture | undefined;
afterEach(async () => {
  await f?.cleanup();
  await a?.cleanup();
});
const estimate = (messages: Parameters<typeof estimateContextTokens>[0]) =>
  estimateContextTokens(messages, true).estimatedTokens;
const facts = {
  historicalGoal: '[2] 已完成历史操作',
  decisions: [],
  observations: ['[2] 只执行一次'],
  assumptions: [],
};
const prepare = async (target: LoopFixture, window = 12000, budget = 8000) =>
  target.registry.events.run(
    AGENT_PREPARE_CONTEXT,
    {
      runId: 'r',
      sessionId: target.log.sessionId,
      windowTokens: window,
      historyBudget: budget,
      staticTokens: 0,
      outputReserve: 1000,
      toolNames: ['blob_read', 'context_search'],
      retry: false,
      messages: deriveMessages(target.log.sessionId, await target.log.records(), {
        audience: { runId: 'r' },
      }).messages,
    },
    async () => ({ managed: false }),
  );
describe('工作集真实请求链路', () => {
  it('无旧摘要的多次长粘贴首轮可继续，检索发现精确中段并经授权分页读取', async () => {
    a = await makeAgentFixture({ attempts: [textStep('继续处理')], runId: 'r' });
    const read = createBlobReadTool({
      locators: createSessionRecordedLocators(a.session.log, { runId: 'r' }),
    });
    const agent = a.agent({ contextWindowTokens: 8192, toolExtensions: [() => [read]] });
    const target = {
      log: a.session.log,
      registry: a.runtime.registry,
      toolContext: agent.toolContext,
      transport: a.transport,
    };
    const original = `${'a'.repeat(10000)}价格单位必须为元；精确中段123.45${'z'.repeat(10000)}`;
    await target.log.append([
      { type: 'user.message', text: original },
      { type: 'assistant.message', text: '第一次结束' },
      { type: 'user.message', text: 'b'.repeat(20000) },
      { type: 'assistant.message', text: '第二次结束' },
    ]);
    const llm = createFakeModelClient({ texts: [JSON.stringify(facts)] });
    const off = attachWorkingSet({
      bus: target.registry.events,
      log: target.log,
      blobs: target.toolContext.blobs,
      llm,
      model: 'fixture',
      lifecycleId: 'l',
      audience: { runId: 'r' },
      limitTokens: 8192,
    });
    const spill = attachSpillPolicy({
      bus: target.registry.events,
      runId: 'r',
      blobs: target.toolContext.blobs,
      historicalReceipts: true,
    });

    try {
      const result = await agent.start({ input: userInput('纠正：新价格125.60。') });
      expect(result.status).toBe('ok');
      expect(target.transport.requests).toHaveLength(1);
      const search = createContextSearchTool({
        log: target.log,
        blobs: target.toolContext.blobs,
        audience: { runId: 'r' },
      });
      const resultSearch = await search.execute({ query: '精确中段123.45' }, target.toolContext);
      expect(resultSearch.ok).toBe(true);
      const found = JSON.parse(resultSearch.output);
      expect(found.hits).toHaveLength(1);
      expect(found.hits[0].source.seq).toBe(1);
      const locator = found.hits[0].archive.locator;
      expect(await createSessionRecordedLocators(target.log, { runId: 'other' }).has(locator)).toBe(
        true,
      ); // 用户原文先由全局收据授权
      const page = await read.execute({ locator, offset: 10000, length: 100 }, target.toolContext);
      expect(page.ok).toBe(true);
      expect(page.output).toContain('123.45');
      const visibility = visibilityOf(
        sourceRefOf((await target.log.records())[0]!),
        deriveMessages(target.log.sessionId, await target.log.records(), {
          audience: { runId: 'r' },
        }),
      );
      expect(visibility.representation).toBe('partial');
    } finally {
      off();
      spill();
    }
  });
  it('后台候选完成前后都不提前生效，下一准备点只采用有收益的原文摘要', async () => {
    f = await makeLoopFixture([]);
    const target = f;
    await target.log.append([
      { type: 'user.message', text: '旧要求' },
      { type: 'assistant.message', text: '历史事实'.repeat(1200) },
      { type: 'user.message', text: '当前问题' },
    ]);
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const llm = createFakeModelClient({ texts: [JSON.stringify(facts)], onCall: () => gate });
    const ready = deferred();
    const off = attachWorkingSet({
      telemetry: (fields) => {
        if (fields['topos.context.outcome'] === 'candidate.ready') {
          ready.resolve();
        }
      },
      bus: target.registry.events,
      log: target.log,
      blobs: target.toolContext.blobs,
      llm,
      model: 'fixture',
      lifecycleId: 'l',
      audience: { runId: 'r' },
      limitTokens: 20000,
    });
    try {
      const cost = estimate(
        deriveMessages(target.log.sessionId, await target.log.records()).messages,
      );
      await prepare(target, 20000, Math.ceil(cost / 0.9));
      expect(llm.calls).toHaveLength(1);
      expect(await target.log.lastSeq()).toBe(3);
      release();
      await ready.promise;
      expect(await target.log.lastSeq()).toBe(3);
      await prepare(target, 20000, 1000);
      const commits = (await target.log.records()).filter(
        (r) => r.value.type === 'session.view-commit',
      );
      expect(
        commits.some(
          (r) =>
            r.value.type === 'session.view-commit' &&
            r.value.edits.some((e) => e.kind === 'segment' && e.summary?.depth === 1),
        ),
      ).toBe(true);
      const prompt = JSON.stringify(llm.calls[0]?.request.messages);
      expect(prompt).toContain('历史事实');
      expect(prompt).not.toContain('此前对话的摘要');
    } finally {
      release();
      off();
    }
  });
  it('恢复贡献缺席时恢复旧折叠原文，部分工具回读不改变完整可见性', async () => {
    f = await makeLoopFixture([]);
    const target = f;
    const original = 'x'.repeat(20000);
    await target.log.append([
      { type: 'user.message', text: original },
      { type: 'assistant.message', text: '结束' },
      { type: 'user.message', text: '继续' },
    ]);
    await foldHistoricalUsers({
      log: target.log,
      blobs: target.toolContext.blobs,
      budget: 1000,
      estimate,
    });
    expect(await recoverUnavailableViews({ log: target.log, available: async () => false })).toBe(
      1,
    );
    expect(
      deriveMessages(target.log.sessionId, await target.log.records()).messages[0]?.content,
    ).toEqual([{ kind: 'text', text: original }]);
  });
});

it('后台生成期间取消后不提交，超时或无效摘要不会形成活动历史', async () => {
  f = await makeLoopFixture([]);
  const target = f;
  await target.log.append([
    { type: 'user.message', text: '旧要求' },
    { type: 'assistant.message', text: '历史事实'.repeat(1200) },
    { type: 'user.message', text: '当前问题' },
  ]);
  const gate = deferred();
  const ready = deferred();
  const llm = createFakeModelClient({ texts: [JSON.stringify(facts)], onCall: () => gate.promise });
  const controller = new AbortController();
  const off = attachWorkingSet({
    bus: target.registry.events,
    log: target.log,
    blobs: target.toolContext.blobs,
    llm,
    model: 'fixture',
    lifecycleId: 'l',
    audience: { runId: 'r' },
    limitTokens: 20000,
    signal: controller.signal,
    telemetry: (fields) => {
      if (fields['topos.context.outcome'] === 'candidate.ready') {
        ready.resolve();
      }
    },
  });
  try {
    const cost = estimate(
      deriveMessages(target.log.sessionId, await target.log.records()).messages,
    );
    await prepare(target, 20000, Math.ceil(cost / 0.9));
    expect(llm.calls).toHaveLength(1);
    controller.abort();
    gate.resolve();
    await ready.promise;
    expect(await target.log.lastSeq()).toBe(3);
    await prepare(target, 20000, 1000);
    expect(await target.log.lastSeq()).toBe(3);
  } finally {
    gate.resolve();
    off();
  }
});

it('旧前缀摘要是不可再归纳的边界，旧长正文仍能在真实请求中折叠后继续', async () => {
  a = await makeAgentFixture({ attempts: [textStep('继续完成')], runId: 'r' });
  const target = a;
  const original = 'x'.repeat(30000);
  const read = createBlobReadTool({
    locators: createSessionRecordedLocators(target.session.log, { runId: 'r' }),
  });
  const agent = target.agent({
    systemPrompt: false,
    contextWindowTokens: 8192,
    maxOutputTokens: 1024,
    toolExtensions: [() => [read]],
    toolFinalizers: [(tools) => tools.filter((tool) => tool.name === 'blob_read')],
  });
  await target.session.log.append([
    {
      type: 'extension',
      extType: 'fixture.old-summary',
      payload: {},
      modelProjection: {
        version: 1,
        kind: 'operation',
        operation: {
          kind: 'replace',
          role: 'user',
          replacesThroughSeq: 0,
          content: [{ kind: 'text', text: '旧摘要边界：更早原文不完整。' }],
        },
      },
    },
    { type: 'user.message', text: original },
    { type: 'assistant.message', text: '旧交互结束' },
  ]);
  const llm = createFakeModelClient({ texts: [JSON.stringify(facts)] });
  const off = attachWorkingSet({
    bus: target.runtime.registry.events,
    log: target.session.log,
    blobs: target.runtime.blobs,
    llm,
    model: 'fixture',
    lifecycleId: 'l',
    audience: { runId: 'r' },
    limitTokens: 8192,
  });
  const spill = attachSpillPolicy({
    bus: target.runtime.registry.events,
    runId: 'r',
    blobs: target.runtime.blobs,
    historicalReceipts: true,
  });
  try {
    const result = await agent.start({ input: userInput('当前输入必须完整') });
    expect(result.status).toBe('ok');
    expect(target.transport.requests).toHaveLength(1);
    const messages = target.transport.requests[0]!.messages;
    expect(
      messages.some((message) =>
        message.content.some(
          (block) => block.kind === 'text' && block.text === '旧摘要边界：更早原文不完整。',
        ),
      ),
    ).toBe(true);
    expect(
      messages.some((message) =>
        message.content.some((block) => block.kind === 'text' && block.text === '当前输入必须完整'),
      ),
    ).toBe(true);
    const edits = (await target.session.log.records()).flatMap((record) =>
      record.value.type === 'session.view-commit' ? record.value.edits : [],
    );
    const folded = edits.find((edit) => edit.kind === 'user');
    if (folded?.kind !== 'user') {
      throw Error('未折叠旧正文');
    }
    expect(new TextDecoder().decode(await target.runtime.blobs.get(folded.archive.locator))).toBe(
      original,
    );
  } finally {
    off();
    spill();
  }
});

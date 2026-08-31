/**
 * 摘要生成与遮蔽结果（tasks 5.3 ~ 5.10）。
 *
 * 压缩是**替换**而不是追加：一次压缩之后，被遮蔽的那段消息在模型眼里不复存在，
 * 取而代之的是一条摘要。这里逐条钉住替换之后必须仍然成立的性质——分层、系统提示词、
 * 逐字可重建、失败不伤会话、不递归、不变量、可观测。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * **引本包的入口**：`compaction.summary` 的投影规则由 `src/register.ts` 的 import
 * 副作用装上。只引 `@/compact` 的话摘要照样落盘，而"重放出来的历史"会全是空的。
 */
import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { CONTEXT_BUILTIN_PLUGIN } from '@/builtin-plugin';

import { MEMORY_BUILTIN_PLUGIN } from '@topos/plugin-memory/node';
const registry = createKernelPluginRegistry();
await activateKernelPluginDefinition(registry, CONTEXT_BUILTIN_PLUGIN, { provenance: 'builtin' });
await activateKernelPluginDefinition(registry, MEMORY_BUILTIN_PLUGIN, { provenance: 'builtin' });
afterAll(() => registry.dispose());
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { COMPACTION_SUMMARY_PREFIX, CONTEXT_TELEMETRY_KEYS, compactSession } from '@/compact';
import { memoryContextEvent } from '@topos/plugin-memory';
import { deriveMessages, type ModelHistory } from '@core/session/derive';
import { createModelRequestAssembler } from '@core/session/request';
import type {
  CompactionStartedEvent,
  CompactionSummaryEvent,
  SessionEvent,
} from '@core/session/types';

import {
  createFakeModelClient,
  openTempSession,
  recordsOf,
  seedHistory,
  type TempSession,
} from './compaction-support.js';

const LIFECYCLE = 'proc-current';
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** core 的包根：两条静态扫描要看 `session/derive.ts`，它仍然住在那边。 */
const coreRoot = path.resolve(packageRoot, '../topos-core');

let session: TempSession | undefined;

afterEach(async () => {
  await session?.cleanup();
  session = undefined;
});

/** 只比对模型真正看到的东西，出身戳不参与。 */
function plain(history: ModelHistory): unknown[] {
  return history.messages.map((message) => ({ role: message.role, content: message.content }));
}

function textOf(history: ModelHistory): string[] {
  return history.messages.flatMap((message) =>
    message.content.filter((block) => block.kind === 'text').map((block) => block.text),
  );
}

async function historyOf(
  current: TempSession,
  audience?: Readonly<Record<string, string>>,
): Promise<ModelHistory> {
  return deriveMessages(
    current.log.sessionId,
    await recordsOf(current.log),
    audience === undefined ? {} : { audience },
  );
}

async function summaryEvents(current: TempSession): Promise<CompactionSummaryEvent[]> {
  return (await recordsOf(current.log))
    .map((record) => record.value)
    .filter((event): event is CompactionSummaryEvent => event.type === 'compaction.summary');
}

function options(current: TempSession, overrides: Record<string, unknown> = {}) {
  return {
    log: current.log,
    llm: createFakeModelClient(),
    model: 'test-model',
    lifecycleId: LIFECYCLE,
    candidateSeq: 6,
    ...overrides,
  };
}

describe('遮蔽结果：替换而不是追加', () => {
  it('全局摘要不读取任何运行私有的记忆槽', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    await session.log.append([
      memoryContextEvent({
        text: '只能给运行 B 看见的记忆',
        query: '私有查询',
        runId: 'run-b',
        turnId: 'turn-b',
        records: [],
        budget: { limitTokens: 512, usedTokens: 12, truncated: false },
        fallback: [],
      }),
    ]);
    const llm = createFakeModelClient();

    await compactSession(options(session, { llm, candidateSeq: await session.log.lastSeq() }));

    const summaryInput = llm.calls[0]?.request.messages
      .flatMap((message) => message.content)
      .filter((block) => block.kind === 'text')
      .map((block) => block.text)
      .join('\n');
    expect(summaryInput).not.toContain('只能给运行 B 看见的记忆');
  });

  it('摘要输入读取当前运行的私有槽，但落盘摘要在后续运行仍然替换会话历史', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    await session.log.append([
      memoryContextEvent({
        text: '只能给运行 A 看见的记忆',
        query: '运行 A',
        runId: 'run-a',
        turnId: 'turn-a',
        records: [],
        budget: { limitTokens: 512, usedTokens: 12, truncated: false },
        fallback: [],
      }),
      memoryContextEvent({
        text: '只能给运行 B 看见的记忆',
        query: '运行 B',
        runId: 'run-b',
        turnId: 'turn-b',
        records: [],
        budget: { limitTokens: 512, usedTokens: 12, truncated: false },
        fallback: [],
      }),
    ]);
    const llm = createFakeModelClient({ texts: ['摘要复述：只能给运行 A 看见的记忆'] });

    await compactSession(
      options(session, {
        llm,
        audience: { runId: 'run-a' },
        candidateSeq: await session.log.lastSeq(),
      }),
    );

    const summaryInput = llm.calls[0]?.request.messages
      .flatMap((message) => message.content)
      .filter((block) => block.kind === 'text')
      .map((block) => block.text)
      .join('\n');
    expect(summaryInput).toContain('只能给运行 A 看见的记忆');
    expect(summaryInput).not.toContain('只能给运行 B 看见的记忆');
    await session.log.append([{ type: 'user.message', text: '下一次运行的新消息' }]);
    for (const runId of ['run-a', 'run-b']) {
      const texts = textOf(await historyOf(session, { runId }));
      expect(texts).toContain(`${COMPACTION_SUMMARY_PREFIX}摘要复述：只能给运行 A 看见的记忆`);
      expect(texts).toContain('下一次运行的新消息');
      expect(texts).not.toContain('第一句');
    }
    expect((await summaryEvents(session))[0]?.audience).toBeUndefined();
    const started = (await recordsOf(session.log))
      .map((record) => record.value)
      .find((event): event is CompactionStartedEvent => event.type === 'compaction.started');
    expect(started?.audience).toEqual({ runId: 'run-a' });
  });

  it('逐层压缩：新摘要顶掉旧摘要及其后的消息，历史里只剩新摘要', async () => {
    session = await openTempSession();
    await seedHistory(session.log);

    const first = await compactSession(
      options(session, { llm: createFakeModelClient({ texts: ['第一层摘要'] }), candidateSeq: 6 }),
    );
    expect(first.status).toBe('completed');
    await session.log.append([{ type: 'user.message', text: '压缩之后又说了一句' }]);

    const lastSeq = await session.log.lastSeq();
    const second = await compactSession(
      options(session, {
        llm: createFakeModelClient({ texts: ['第二层摘要'] }),
        candidateSeq: lastSeq,
      }),
    );
    expect(second.status).toBe('completed');

    const texts = textOf(await historyOf(session));
    expect(texts.some((text) => text.includes('第二层摘要'))).toBe(true);
    expect(texts.some((text) => text.includes('第一层摘要'))).toBe(false);
    expect(texts.some((text) => text.includes('压缩之后又说了一句'))).toBe(false);
    // 系统提示词 + 唯一一条摘要。
    expect((await historyOf(session)).messages.map((message) => message.role)).toEqual([
      'system',
      'user',
    ]);
  });

  it('候选边界切断配对时，落进日志的摘要记的是推移之后的序号', async () => {
    session = await openTempSession();
    await seedHistory(session.log);

    // 序号 4 是那条发起调用的助手消息，它的结果在 5 —— 直接照办会造出孤儿结果。
    const result = await compactSession(options(session, { candidateSeq: 4 }));

    expect(result).toMatchObject({ status: 'completed', maskedThroughSeq: 3 });
    const [event] = await summaryEvents(session);
    expect(event?.replacesThroughSeq).toBe(3);

    const history = await historyOf(session);
    const called = new Set(
      history.messages.flatMap((message) =>
        message.content.filter((block) => block.kind === 'tool_use').map((block) => block.callId),
      ),
    );
    const results = history.messages.flatMap((message) =>
      message.content.filter((block) => block.kind === 'tool_result').map((block) => block.callId),
    );
    expect(results.filter((callId) => !called.has(callId))).toEqual([]);
  });

  it('系统提示词不被任何摘要顶掉——它不在被遮蔽的消息序列里', async () => {
    session = await openTempSession();
    await seedHistory(session.log);

    await compactSession(options(session, { candidateSeq: await session.log.lastSeq() }));

    const history = await historyOf(session);
    expect(history.messages[0]?.role).toBe('system');
    expect(history.messages[0]?.origin.sourceType).toBe('system.prompt');
    expect(textOf(history)[0]).toBe('你是 Topos。');
  });
});

describe('摘要文本：逐字可重建', () => {
  it('说明性前缀写在事件里，投影出来的文本与事件内容逐字相同', async () => {
    session = await openTempSession();
    await seedHistory(session.log);

    await compactSession(
      options(session, { llm: createFakeModelClient({ texts: ['正文：改了超时。'] }) }),
    );

    const [event] = await summaryEvents(session);
    expect(event?.summary.startsWith(COMPACTION_SUMMARY_PREFIX)).toBe(true);
    expect(event?.summary).toContain('正文：改了超时。');

    // 重放：从日志重新投影，模型看到的那段文本与事件里存的一模一样。
    const projected = textOf(await historyOf(session)).find((text) =>
      text.startsWith(COMPACTION_SUMMARY_PREFIX),
    );
    expect(projected).toBe(event?.summary);
  });

  it('投影函数不认识任何压缩文案：包裹文字只可能来自事件本身', async () => {
    /*
     * 两处都要扫：core 的**投影引擎**（`derive.ts`，它只按注册表分派）与本包的
     * **那条投影规则**（`events.ts`）。外置之后规则搬到了这边，只扫 core 那份
     * 就成了一条恒真断言——包裹文字要是被搬回投影里，它一个字都不会说。
     */
    const derive = await readFile(path.join(coreRoot, 'src/session/derive.ts'), 'utf8');
    const rule = await readFile(path.join(packageRoot, 'src/events.ts'), 'utf8');

    expect(derive).not.toContain(COMPACTION_SUMMARY_PREFIX);
    expect(rule).not.toContain(COMPACTION_SUMMARY_PREFIX);
    // 投影引擎不得反向依赖任何能力块——那是"派生时拼接事件之外的内容"唯一可能的来源。
    expect(derive).not.toMatch(/from '@topos\/plugin-/);
  });

  it('那次生成调用的输入可从日志重建：指令原文记在开始标记里', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    const llm = createFakeModelClient();

    await compactSession(options(session, { llm, instruction: '请压缩以上对话。' }));

    const started = (await recordsOf(session.log))
      .map((record) => record.value)
      .find((event): event is CompactionStartedEvent => event.type === 'compaction.started');
    expect(started?.instruction).toBe('请压缩以上对话。');

    const sent = llm.calls[0]?.request.messages ?? [];
    const lastText = sent.at(-1)?.content.find((block) => block.kind === 'text');
    expect(lastText?.kind === 'text' ? lastText.text : undefined).toBe('请压缩以上对话。');
    // 其余消息全部来自日志投影：出身戳上的会话与本会话一致。
    expect(sent.slice(0, -1).every((message) => message.origin.sessionId === 'sess-1')).toBe(true);
  });
});

describe('生成失败不破坏会话', () => {
  it('模型调用失败：不写摘要事件，模型历史逐条不变，压缩以可检测的未完成状态收场', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    const before = plain(await historyOf(session));

    const result = await compactSession(
      options(session, { llm: createFakeModelClient({ fails: new Error('端点 503') }) }),
    );

    expect(result).toMatchObject({ status: 'failed' });
    expect(await summaryEvents(session)).toEqual([]);
    expect(plain(await historyOf(session))).toEqual(before);

    const finished = (await recordsOf(session.log))
      .map((record) => record.value)
      .filter((event) => event.type === 'compaction.finished');
    expect(finished).toHaveLength(1);
    expect(finished[0]).toMatchObject({ outcome: 'failed' });
  });

  it('失败之后会话照常继续：能再发一轮，也能再压缩一次', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    await compactSession(
      options(session, { llm: createFakeModelClient({ fails: new Error('端点 503') }) }),
    );

    await session.log.append([{ type: 'user.message', text: '那就先跑测试' }]);
    const request = await createModelRequestAssembler({ log: session.log }).assemble();
    expect(request.messages.at(-1)?.origin.sourceType).toBe('user.message');

    const retried = await compactSession(options(session, { candidateSeq: 6 }));
    expect(retried.status).toBe('completed');
  });

  it('模型回了空摘要同样算失败：拿一段空白顶掉整段历史等于把历史丢了', async () => {
    session = await openTempSession();
    await seedHistory(session.log);

    const result = await compactSession(
      options(session, { llm: createFakeModelClient({ texts: ['   '] }) }),
    );

    expect(result).toMatchObject({ status: 'failed' });
    expect(await summaryEvents(session)).toEqual([]);
  });
});

describe('生成摘要的那次调用不会再触发压缩', () => {
  it('生成期间再发起的压缩被锁挡住，日志里只会有一条摘要', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    let nested: unknown;
    const llm = createFakeModelClient({
      texts: ['摘要正文'],
      onCall: async () => {
        nested = await compactSession(options(session as TempSession, { candidateSeq: 6 }));
      },
    });

    const result = await compactSession(options(session, { llm }));

    expect(result.status).toBe('completed');
    expect(nested).toMatchObject({ status: 'rejected', code: 'lock.in-flight' });
    expect(await summaryEvents(session)).toHaveLength(1);
  });

  it('压缩不经过循环的任何拦截点：它压根不认识 loop 与事件总线', async () => {
    const source = await readFile(path.join(packageRoot, 'src/compact.ts'), 'utf8');

    // 结构保证，而不是"记得把标志位设上"：没有这条依赖，就没有任何路径能让
    // 生成摘要的那次调用再走一遍 agent.pre-step 上挂着的触发策略。
    expect(source).not.toMatch(/AGENT_PRE_STEP|TOOLS_POST_EXECUTE/);
    expect(source).not.toContain('EventBus');
  });
});

describe('压缩之后仍然成立的两条外部契约', () => {
  it('不变量校验照常通过，不会报 message.not-in-log', async () => {
    session = await openTempSession();
    await seedHistory(session.log);

    await compactSession(options(session));
    await session.log.append([{ type: 'user.message', text: '继续' }]);

    const request = await createModelRequestAssembler({ log: session.log }).assemble();

    // 注意顺序：摘要**排在幸存消息之前**，尽管它自身的序号最大——它顶掉的是一段
    // 前缀，就站在那段前缀的位置上。P1 的投影原本是 `push` 到末尾，只在
    // 「遮蔽到最后一条」的情形下被测过，那时摘要放哪儿都一样；压缩真的跑起来
    // 之后这条才暴露，已在 `derive.ts` 修正并由 `test/session/derive.test.ts` 守住。
    expect(request.messages.map((message) => message.origin.sourceType)).toEqual([
      'system.prompt',
      'compaction.summary',
      'user.message',
      'user.message',
    ]);
  });

  it('写出 topos.context.tokens_before / tokens_after 两个 span 属性', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    await session.log.append([{ type: 'user.message', text: '很长的一段粘贴内容。'.repeat(200) }]);
    const fields: Record<string, string | number>[] = [];

    const result = await compactSession(
      options(session, {
        candidateSeq: await session.log.lastSeq(),
        telemetry: (payload: Record<string, string | number>) => fields.push(payload),
      }),
    );

    expect(result.status).toBe('completed');
    expect(fields).toHaveLength(1);
    expect(Object.keys(fields[0] ?? {}).sort()).toEqual([...CONTEXT_TELEMETRY_KEYS].sort());
    const before = fields[0]?.['topos.context.tokens_before'] as number;
    const after = fields[0]?.['topos.context.tokens_after'] as number;
    expect(before).toBeGreaterThan(0);
    expect(after).toBeLessThan(before);
  });

  it('遥测出口抛错不影响压缩本身——观测是附加品', async () => {
    session = await openTempSession();
    await seedHistory(session.log);

    const result = await compactSession(
      options(session, {
        telemetry: () => {
          throw new Error('遥测后端挂了');
        },
      }),
    );

    expect(result.status).toBe('completed');
  });
});

describe('没什么可压缩的时候不写锁', () => {
  it('候选范围为空 → 直接拒绝，日志一个字不多', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    const before = (await recordsOf(session.log)).length;

    const result = await compactSession(options(session, { candidateSeq: 0 }));

    expect(result).toMatchObject({ status: 'rejected', code: 'range.empty' });
    expect((await recordsOf(session.log)).length).toBe(before);
  });

  it('范围里只有系统提示词也算空——那不是"消息"，遮蔽它什么也省不下来', async () => {
    session = await openTempSession();
    await session.log.append([
      { type: 'session.started', sessionId: 'sess-1' },
      { type: 'system.prompt', text: '你是 Topos。' },
    ] satisfies SessionEvent[]);

    const result = await compactSession(options(session, { candidateSeq: 2 }));

    expect(result).toMatchObject({ status: 'rejected', code: 'range.empty' });
  });
});

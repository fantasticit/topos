/**
 * tasks 1.1–1.4：溢出策略挂在 `tools.post-execute` 上，而不是长在每个工具里。
 *
 * 本文件的每个用例都用**自己不做任何截断**的替身工具。这不是省事——它正是被测的性质：
 * 截断只发生在拦截点上，因此「哪个工具漏了截断」这种事从结构上就不可能存在，
 * 而漏截断的后果没有任何地方能发现（模型把半截数据当全部）。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { BLOB_READ_TOOL_NAME } from '@/blob-read';
import {
  DEFAULT_TOOL_OUTPUT_LIMIT,
  SPILL_FAILED_NOTE,
  attachSpillPolicy,
  spillNoteOf,
} from '@/spill-policy';
import {
  createRegistry,
  TOOLS_POST_EXECUTE,
  TRUNCATION_MARKER,
  type ToolCallOutcome,
} from '@topos/core';
import { makeLoopFixture, type LoopFixture } from '@topos/core/testing';

let fixture: LoopFixture | undefined;

const decoder = new TextDecoder();

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function bulk(chars: number): string {
  return 'x'.repeat(chars);
}

/**
 * 把一条「工具已经执行完、一个字符都没截」的结局递进执行后拦截点，返回链条的结局。
 *
 * 直接驱动 `tools.post-execute` 这条公开的瀑布，而不经 core 的分发器：被测的是本插件
 * 挂在这一点上的拦截器，分发器何时、以什么载荷触发它是 core 的事。
 */
async function runOnce(
  _fx: LoopFixture,
  registry: ReturnType<typeof createRegistry>,
  reply: { ok: boolean; output: string; exitCode?: number },
): Promise<readonly ToolCallOutcome[]> {
  const outcome: ToolCallOutcome = {
    callId: 'a',
    name: 'Probe',
    kind: 'read',
    status: reply.ok ? 'ok' : 'error',
    result: reply,
    failure: undefined,
    approval: undefined,
    startedAt: 0,
    durationMs: 0,
  };
  return [
    await registry.events.run(
      TOOLS_POST_EXECUTE,
      { runId: 'r', call: { callId: 'a', name: 'Probe' }, outcome },
      async () => outcome,
    ),
  ];
}

describe('溢出策略挂在执行后拦截点上', () => {
  it('超阈输出被换成带截断标记的预览，工具自己一个字符都没截', async () => {
    fixture = await makeLoopFixture([]);
    const registry = createRegistry();
    attachSpillPolicy({ bus: registry.events, blobs: fixture.toolContext.blobs });
    const full = bulk(DEFAULT_TOOL_OUTPUT_LIMIT * 2);

    const outcomes = await runOnce(fixture, registry, { ok: true, output: full });

    const result = outcomes[0]?.result;
    expect(result?.truncated).toBe(true);
    // 截断说明只说一遍：core 的标记不再叠在本插件的附注前面。
    expect(result?.output).not.toContain(TRUNCATION_MARKER);
    expect(result?.output).toContain(BLOB_READ_TOOL_NAME);
    expect(result?.output.length).toBeLessThan(full.length);
  });

  it('完整内容落进对象库，逐字节可回读，且定位符出现在给模型的正文里', async () => {
    fixture = await makeLoopFixture([]);
    const registry = createRegistry();
    attachSpillPolicy({ bus: registry.events, blobs: fixture.toolContext.blobs });
    const full = bulk(DEFAULT_TOOL_OUTPUT_LIMIT * 2);

    const outcomes = await runOnce(fixture, registry, { ok: true, output: full });

    const result = outcomes[0]?.result;
    const locator = result?.locator ?? '';
    expect(decoder.decode(await fixture.toolContext.blobs.get(locator))).toBe(full);
    // 定位符只放在结构化字段里等于没放：模型看得到的只有正文。
    expect(result?.output).toContain(locator);
  });

  /**
   * **怎么回读只在附注里说一遍。** `70-context.md` 挂在 `compaction` 标志上，自动压缩
   * 关着时整节不在，而溢出照常发生——附注是唯一与截断同条件的落点，所以它必须自己
   * 说出工具名与入参名，不能只给一个裸定位符让模型去别处找说明。
   */
  it('截断附注写出回读工具名与 locator 入参，且与导出的附注函数逐字一致', async () => {
    fixture = await makeLoopFixture([]);
    const registry = createRegistry();
    attachSpillPolicy({ bus: registry.events, blobs: fixture.toolContext.blobs });

    const outcomes = await runOnce(fixture, registry, {
      ok: true,
      output: bulk(DEFAULT_TOOL_OUTPUT_LIMIT * 2),
    });

    const result = outcomes[0]?.result;
    const note = result?.output.slice(result.output.lastIndexOf('\n') + 1) ?? '';
    expect(note).toBe(spillNoteOf(result?.bytes ?? -1, result?.locator ?? ''));
    expect(note).toContain(BLOB_READ_TOOL_NAME);
    expect(note).toContain(`locator=${result?.locator ?? ''}`);
  });

  it('阈值可收紧', async () => {
    fixture = await makeLoopFixture([]);
    const registry = createRegistry();
    attachSpillPolicy({ bus: registry.events, blobs: fixture.toolContext.blobs, limit: 50 });

    const outcomes = await runOnce(fixture, registry, { ok: true, output: bulk(200) });

    expect(outcomes[0]?.result.truncated).toBe(true);
    // 截断说明只说一遍：core 的标记不再叠在本插件的附注前面。
    expect(outcomes[0]?.result.output).not.toContain(TRUNCATION_MARKER);
    expect(outcomes[0]?.result.output).toContain(BLOB_READ_TOOL_NAME);
  });

  it('未超阈时原样通过，不写对象库、不产生定位符', async () => {
    fixture = await makeLoopFixture([]);
    const registry = createRegistry();
    attachSpillPolicy({ bus: registry.events, blobs: fixture.toolContext.blobs });

    const outcomes = await runOnce(fixture, registry, { ok: true, output: '短' });

    expect(outcomes[0]?.result.output).toBe('短');
    expect(outcomes[0]?.result.locator).toBeUndefined();
    expect(outcomes[0]?.result.truncated).toBeFalsy();
  });

  it('失败结局同样被截断——一条失败命令的巨量 stderr 最该被挡住', async () => {
    fixture = await makeLoopFixture([]);
    const registry = createRegistry();
    attachSpillPolicy({ bus: registry.events, blobs: fixture.toolContext.blobs });
    const full = bulk(DEFAULT_TOOL_OUTPUT_LIMIT * 2);

    const outcomes = await runOnce(fixture, registry, { ok: false, output: full, exitCode: 7 });

    expect(outcomes[0]?.result.truncated).toBe(true);
    // 截断说明只说一遍：core 的标记不再叠在本插件的附注前面。
    expect(outcomes[0]?.result.output).not.toContain(TRUNCATION_MARKER);
    expect(outcomes[0]?.result.output).toContain(BLOB_READ_TOOL_NAME);
    // 策略只动正文，不吃结构化字段：退出码没了，循环就判不出这次是失败。
    expect(outcomes[0]?.result.ok).toBe(false);
    expect(outcomes[0]?.result.exitCode).toBe(7);
  });

  it('落盘失败时仍然截断，并在正文里说明全文没保住', async () => {
    fixture = await makeLoopFixture([]);
    const registry = createRegistry();
    attachSpillPolicy({
      bus: registry.events,
      blobs: {
        ...fixture.toolContext.blobs,
        // 本地实现不包装 fs 错误，盘满就是一个裸的 ENOSPC 抛上来。
        put: async () => {
          throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
        },
      },
    });
    const full = bulk(DEFAULT_TOOL_OUTPUT_LIMIT * 2);

    const outcomes = await runOnce(fixture, registry, { ok: true, output: full });

    // 放全文进上下文会把这一轮直接撑爆——那正是本策略要防的事。
    expect(outcomes[0]?.result.output.length).toBeLessThan(full.length);
    // 截断说明只说一遍：core 的标记不再叠在本插件的附注前面。
    expect(outcomes[0]?.result.output).not.toContain(TRUNCATION_MARKER);
    expect(outcomes[0]?.result.output).toContain(SPILL_FAILED_NOTE);
    expect(outcomes[0]?.result.locator).toBeUndefined();
  });

  it('溢出时填上完整内容的字节数，且它数的是字节不是字符', async () => {
    fixture = await makeLoopFixture([]);
    const registry = createRegistry();
    attachSpillPolicy({ bus: registry.events, blobs: fixture.toolContext.blobs, limit: 50 });
    // 每个 '汉' 三字节：按字符数记会记成 200，差三倍——回读的范围判定全靠这个数。
    const full = '汉'.repeat(200);

    const outcomes = await runOnce(fixture, registry, { ok: true, output: full });

    const result = outcomes[0]?.result;
    expect(result?.bytes).toBe(600);
    expect((await fixture.toolContext.blobs.get(result?.locator ?? '')).byteLength).toBe(600);
  });

  it('未超阈时不填字节数——它只在有东西可回读时才有意义', async () => {
    fixture = await makeLoopFixture([]);
    const registry = createRegistry();
    attachSpillPolicy({ bus: registry.events, blobs: fixture.toolContext.blobs });

    const outcomes = await runOnce(fixture, registry, { ok: true, output: '短' });

    expect(outcomes[0]?.result.bytes).toBeUndefined();
  });

  it('落盘失败时定位符与字节数一并缺席——留下一个查不回来的大小只会招来白跑的回读', async () => {
    fixture = await makeLoopFixture([]);
    const registry = createRegistry();
    attachSpillPolicy({
      bus: registry.events,
      blobs: {
        ...fixture.toolContext.blobs,
        put: async () => {
          throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
        },
      },
    });

    const outcomes = await runOnce(fixture, registry, {
      ok: true,
      output: bulk(DEFAULT_TOOL_OUTPUT_LIMIT * 2),
    });

    expect(outcomes[0]?.result.bytes).toBeUndefined();
    expect(outcomes[0]?.result.locator).toBeUndefined();
  });

  it('卸载策略后主循环照常执行，输出原样进上下文', async () => {
    fixture = await makeLoopFixture([]);
    const registry = createRegistry();
    const detach = attachSpillPolicy({ bus: registry.events, blobs: fixture.toolContext.blobs });
    const full = bulk(DEFAULT_TOOL_OUTPUT_LIMIT * 2);

    detach();
    const outcomes = await runOnce(fixture, registry, { ok: true, output: full });

    expect(outcomes[0]?.status).toBe('ok');
    expect(outcomes[0]?.result.output).toBe(full);
    expect(outcomes[0]?.result.locator).toBeUndefined();
  });
});

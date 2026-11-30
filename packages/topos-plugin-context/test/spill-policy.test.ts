import { afterEach, describe, expect, it } from 'vitest';

import { BLOB_READ_TOOL_NAME } from '@/blob-read';
import {
  DEFAULT_TOOL_OUTPUT_LIMIT,
  SPILL_FAILED_NOTE,
  attachSpillPolicy,
  spillNoteOf,
} from '@/spill-policy';
import { TRUNCATION_MARKER, type ToolCallOutcome, type ToolResult } from '@topos/core';
import {
  makeAgentFixture,
  textStep,
  toolStep,
  userInput,
  type AgentFixture,
} from '@topos/core/testing';
import { SPILL_CONFIG_KEY } from '@/runtime';

let fixture: AgentFixture | undefined;

const decoder = new TextDecoder();

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function bulk(chars: number): string {
  return 'x'.repeat(chars);
}

/** 经真实 agent 装配执行，不再手动触发已经退役的单条截断瀑布。 */
async function runOnce(
  fx: AgentFixture,
  _registry: AgentFixture['runtime']['registry'],
  reply: ToolResult,
): Promise<readonly ToolCallOutcome[]> {
  const agent = fx.agent({
    extensions: { [SPILL_CONFIG_KEY]: { enabled: false } },
    extraTools: [
      {
        name: 'Probe',
        description: '示例读取',
        inputSchema: { type: 'object', properties: {} },
        execute: async () => reply,
      },
    ],
  });
  return (await agent.start({ input: userInput('执行') })).toolOutcomes;
}

describe('分发层按公开贡献统一呈现输出', () => {
  it('超阈输出被换成带截断标记的预览，工具自己一个字符都没截', async () => {
    fixture = await makeAgentFixture({
      attempts: [toolStep([{ callId: 'a', name: 'Probe' }]), textStep('完成')],
    });
    const registry = fixture.runtime.registry;
    attachSpillPolicy({ bus: registry.events, blobs: fixture.runtime.blobs });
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
    fixture = await makeAgentFixture({
      attempts: [toolStep([{ callId: 'a', name: 'Probe' }]), textStep('完成')],
    });
    const registry = fixture.runtime.registry;
    attachSpillPolicy({ bus: registry.events, blobs: fixture.runtime.blobs });
    const full = bulk(DEFAULT_TOOL_OUTPUT_LIMIT * 2);

    const outcomes = await runOnce(fixture, registry, { ok: true, output: full });

    const result = outcomes[0]?.result;
    const locator = result?.locator ?? '';
    expect(decoder.decode(await fixture.runtime.blobs.get(locator))).toBe(full);
    // 定位符只放在结构化字段里等于没放：模型看得到的只有正文。
    expect(result?.output).toContain(locator);
  });

  /**
   * **怎么回读只在附注里说一遍。** `70-context.md` 挂在 `compaction` 标志上，自动压缩
   * 关着时整节不在，而溢出照常发生——附注是唯一与截断同条件的落点，所以它必须自己
   * 说出工具名与入参名，不能只给一个裸定位符让模型去别处找说明。
   */
  it('截断附注写出回读工具名与 locator 入参，且与导出的附注函数逐字一致', async () => {
    fixture = await makeAgentFixture({
      attempts: [toolStep([{ callId: 'a', name: 'Probe' }]), textStep('完成')],
    });
    const registry = fixture.runtime.registry;
    attachSpillPolicy({ bus: registry.events, blobs: fixture.runtime.blobs });

    const outcomes = await runOnce(fixture, registry, {
      ok: true,
      output: bulk(DEFAULT_TOOL_OUTPUT_LIMIT * 2),
    });

    const result = outcomes[0]?.result;
    const note = result?.output.split('\n').find((line) => line.includes('locator=')) ?? '';
    expect(note).toBe(spillNoteOf(result?.bytes ?? -1, result?.locator ?? ''));
    expect(note).toContain(BLOB_READ_TOOL_NAME);
    expect(note).toContain(`locator=${result?.locator ?? ''}`);
  });

  it('阈值可收紧', async () => {
    fixture = await makeAgentFixture({
      attempts: [toolStep([{ callId: 'a', name: 'Probe' }]), textStep('完成')],
    });
    const registry = fixture.runtime.registry;
    attachSpillPolicy({ bus: registry.events, blobs: fixture.runtime.blobs, limit: 500 });

    const outcomes = await runOnce(fixture, registry, { ok: true, output: bulk(2000) });

    expect(outcomes[0]?.result.truncated).toBe(true);
    // 截断说明只说一遍：core 的标记不再叠在本插件的附注前面。
    expect(outcomes[0]?.result.output).not.toContain(TRUNCATION_MARKER);
    expect(outcomes[0]?.result.output).toContain(BLOB_READ_TOOL_NAME);
  });

  it('未超阈时原样通过，不写对象库、不产生定位符', async () => {
    fixture = await makeAgentFixture({
      attempts: [toolStep([{ callId: 'a', name: 'Probe' }]), textStep('完成')],
    });
    const registry = fixture.runtime.registry;
    attachSpillPolicy({ bus: registry.events, blobs: fixture.runtime.blobs });

    const outcomes = await runOnce(fixture, registry, { ok: true, output: '短' });

    expect(outcomes[0]?.result.output).toBe('短');
    expect(outcomes[0]?.result.locator).toBeUndefined();
    expect(outcomes[0]?.result.truncated).toBeFalsy();
  });

  it('失败结局同样被截断——一条失败命令的巨量 stderr 最该被挡住', async () => {
    fixture = await makeAgentFixture({
      attempts: [toolStep([{ callId: 'a', name: 'Probe' }]), textStep('完成')],
    });
    const registry = fixture.runtime.registry;
    attachSpillPolicy({ bus: registry.events, blobs: fixture.runtime.blobs });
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
    fixture = await makeAgentFixture({
      attempts: [toolStep([{ callId: 'a', name: 'Probe' }]), textStep('完成')],
    });
    const registry = fixture.runtime.registry;
    attachSpillPolicy({
      bus: registry.events,
      blobs: {
        ...fixture.runtime.blobs,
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
    fixture = await makeAgentFixture({
      attempts: [toolStep([{ callId: 'a', name: 'Probe' }]), textStep('完成')],
    });
    const registry = fixture.runtime.registry;
    attachSpillPolicy({ bus: registry.events, blobs: fixture.runtime.blobs, limit: 500 });
    // 每个 '汉' 三字节：按字符数记会记成 2000，差三倍——回读的范围判定全靠这个数。
    const full = '汉'.repeat(2000);

    const outcomes = await runOnce(fixture, registry, { ok: true, output: full });

    const result = outcomes[0]?.result;
    expect(result?.bytes).toBe(6000);
    expect((await fixture.runtime.blobs.get(result?.locator ?? '')).byteLength).toBe(6000);
  });

  it('未超阈时不填字节数——它只在有东西可回读时才有意义', async () => {
    fixture = await makeAgentFixture({
      attempts: [toolStep([{ callId: 'a', name: 'Probe' }]), textStep('完成')],
    });
    const registry = fixture.runtime.registry;
    attachSpillPolicy({ bus: registry.events, blobs: fixture.runtime.blobs });

    const outcomes = await runOnce(fixture, registry, { ok: true, output: '短' });

    expect(outcomes[0]?.result.bytes).toBeUndefined();
  });

  it('落盘失败时定位符与字节数一并缺席——留下一个查不回来的大小只会招来白跑的回读', async () => {
    fixture = await makeAgentFixture({
      attempts: [toolStep([{ callId: 'a', name: 'Probe' }]), textStep('完成')],
    });
    const registry = fixture.runtime.registry;
    attachSpillPolicy({
      bus: registry.events,
      blobs: {
        ...fixture.runtime.blobs,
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
    fixture = await makeAgentFixture({
      attempts: [toolStep([{ callId: 'a', name: 'Probe' }]), textStep('完成')],
    });
    const registry = fixture.runtime.registry;
    const detach = attachSpillPolicy({ bus: registry.events, blobs: fixture.runtime.blobs });
    const full = bulk(DEFAULT_TOOL_OUTPUT_LIMIT * 2);

    detach();
    const outcomes = await runOnce(fixture, registry, { ok: true, output: full });

    expect(outcomes[0]?.status).toBe('ok');
    expect(outcomes[0]?.result.output).toBe(full);
    expect(outcomes[0]?.result.locator).toBeUndefined();
  });
});

describe('完整输出引用复用', () => {
  it('工具已有全文引用时，不用长预览覆盖原件引用', async () => {
    fixture = await makeAgentFixture({
      attempts: [toolStep([{ callId: 'a', name: 'Probe' }]), textStep('完成')],
    });
    const registry = fixture.runtime.registry;
    attachSpillPolicy({ bus: registry.events, blobs: fixture.runtime.blobs });
    const original = '原始全文'.repeat(20_000);
    const ref = await fixture.runtime.blobs.put(new TextEncoder().encode(original));
    const preview = '预览'.repeat(20_000);

    const outcomes = await runOnce(fixture, registry, {
      ok: true,
      output: preview,
      locator: ref.locator,
      bytes: ref.bytes,
      truncated: true,
    });

    expect(outcomes[0]?.result.locator).toBe(ref.locator);
    expect(decoder.decode(await fixture.runtime.blobs.get(outcomes[0]?.result.locator ?? ''))).toBe(
      original,
    );
    const stored = await fixture.runtime.blobs.list?.();
    expect(stored?.map(({ locator }) => locator)).toEqual([ref.locator]);
  });
});

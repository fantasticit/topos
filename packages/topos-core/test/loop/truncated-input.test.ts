/**
 * **工具入参被截断**：先放大输出上限重来，放大之后仍装不下才刹车。
 *
 * ## 它补的是哪一种现场
 *
 * 长任务里模型要写一个大文件：先说一句"现在写入完整文件："，再发一个几十 KB 入参的
 * 调用，撞上本轮输出上限，JSON 没写完。第一版把半截调用交给模型、让它"改小"，
 * 而输出上限一个字没变——模型照旧说同一句话、发同一份入参，在同一个位置再断一次，
 * 一路烧到几千步的轮数上限。用户看到的是模型一遍遍重复同一句话，像模型退化。
 *
 * 根治在运行时这一侧：**截断了就放大上限把这一步重新生成**（`loop/step.ts` 的
 * `escalateTruncation`）。刹车只兜"放大之后仍然装不下、且连续几步都这样"的底。
 *
 * ## 另一种不是截断的"入参不合法"
 *
 * 写完了但语法错（字符串里没转义的双引号）不是长度问题。第一版对它也说"多半太长，
 * 请改小"，模型于是一遍遍删减一个本来只有几百字节的 `ask_user`。
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_MAX_TRUNCATED_TOOL_STEPS,
  ESCALATED_OUTPUT_FLOOR,
  OUTPUT_BUDGET_RAISED_CODE,
  OUTPUT_BUDGET_REJECTED_CODE,
} from '@/loop/failure';
import { runAgentLoop } from '@/loop/run';
import type { ModelStreamChunk } from '@/model/types';
import type { SessionEvent } from '@/session/types';

import type { ScriptedAttempt } from '../model/support';
import {
  fakeTool,
  makeLoopFixture,
  textStep,
  toolStep,
  userInput,
  type LoopFixture,
} from './support';

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 一次"先说一句话、再发一个没写完的工具调用、撞了输出上限"的响应。 */
function truncatedCall(callId: string, outputTokens = 4_000): ScriptedAttempt {
  const chunks: ModelStreamChunk[] = [
    { type: 'message_start', messageId: 'm-1' },
    { type: 'text_delta', text: '现在写入完整文件：' },
    { type: 'tool_call_start', callId, name: 'Write' },
    { type: 'tool_call_input_delta', callId, partialJson: '{"path":"a.md","content":"很长' },
    { type: 'tool_call_end', callId },
    { type: 'stop', reason: 'max_output_tokens' },
    {
      type: 'usage',
      usage: { inputTokens: 10, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 },
    },
  ];
  return { chunks };
}

/** 一次入参写完了、但语法错的调用（端点正常结束，不是截断）。 */
function syntaxErrorCall(callId: string): ScriptedAttempt {
  const chunks: ModelStreamChunk[] = [
    { type: 'message_start', messageId: 'm-1' },
    { type: 'tool_call_start', callId, name: 'ask_user' },
    { type: 'tool_call_input_delta', callId, partialJson: '{"prompt":["选"方案A"吗"]}' },
    { type: 'tool_call_end', callId },
    { type: 'stop', reason: 'tool_use' },
    {
      type: 'usage',
      usage: { inputTokens: 10, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 },
    },
  ];
  return { chunks };
}

function run(fx: LoopFixture, tools: ReturnType<typeof fakeTool>[]) {
  return runAgentLoop({
    runId: 'run-truncated',
    log: fx.log,
    model: fx.model,
    modelName: 'test-model',
    tools,
    toolContext: fx.toolContext,
    events: fx.sink,
    maxTurns: 30,
    input: userInput('把报告写进 report.md'),
  });
}

function toolResults(events: readonly SessionEvent[]) {
  return events.filter((event) => event.type === 'tool.result');
}

function noticeCodes(fx: LoopFixture): readonly (string | undefined)[] {
  return fx.events.map((event) => (event.type === 'notice' ? event.code : undefined));
}

describe('截断之后放大输出上限重来', () => {
  it('放大之后写完了：工具照常执行，半截调用不进历史', async () => {
    fixture = await makeLoopFixture([
      truncatedCall('c1', 4_000),
      toolStep([{ callId: 'c2', name: 'Write', input: { path: 'a.md', content: '完整内容' } }]),
      textStep('写好了。'),
    ]);
    const tool = fakeTool({ name: 'Write' });

    const result = await run(fixture, [tool]);

    expect(result.status).toBe('ok');
    expect(tool.inputs).toEqual([{ path: 'a.md', content: '完整内容' }]);
    // 第一次按原配置（没配就是不传），第二次放大到下限。
    expect(fixture.transport.requests[0]?.maxOutputTokens).toBeUndefined();
    expect(fixture.transport.requests[1]?.maxOutputTokens).toBe(ESCALATED_OUTPUT_FLOOR);
    // 模型的历史里没有那段没写完的调用，也没有"入参不合法"的回话。
    const records = await fixture.records();
    expect(
      records.some(
        (event) =>
          event.type === 'assistant.message' &&
          (event.toolCalls ?? []).some((call) => call.malformedInput !== undefined),
      ),
    ).toBe(false);
    expect(toolResults(records).every((event) => !event.isError)).toBe(true);
    // 界面上说清楚为什么同一句话又出现了一次。
    expect(noticeCodes(fixture)).toContain(OUTPUT_BUDGET_RAISED_CODE);
  });

  it('放大量以实测输出为底翻倍：端点缺省上限比下限还大时不会反而调小', async () => {
    fixture = await makeLoopFixture([
      truncatedCall('c1', 20_000),
      toolStep([{ callId: 'c2', name: 'Write', input: { path: 'a.md' } }]),
      textStep('好'),
    ]);

    await run(fixture, [fakeTool({ name: 'Write' })]);

    expect(fixture.transport.requests[1]?.maxOutputTokens).toBe(40_000);
  });

  /** 放大后的值可能超过模型本身的最大输出。这一步不能因为一次尝试性的放大而失败。 */
  it('端点拒绝放大后的上限：退回原结果，模型收到"改小"的回话，运行继续', async () => {
    fixture = await makeLoopFixture([
      truncatedCall('c1'),
      { throws: { status: 400, message: 'max_tokens 超过上限' } },
      textStep('那我分段写。'),
    ]);

    const result = await run(fixture, [fakeTool({ name: 'Write' })]);

    expect(result.status).toBe('ok');
    expect(noticeCodes(fixture)).toContain(OUTPUT_BUDGET_REJECTED_CODE);
    const [first] = toolResults(await fixture.records());
    expect(first?.isError).toBe(true);
    expect(first?.output).toContain('没有写完');
  });
});

describe('放大之后仍然装不下', () => {
  it('连续撞满上限才终止，每一步都先放大重来过', async () => {
    // 脚本用尽后假传输层重复最后一项：模型"永远"发同一个残缺调用。
    fixture = await makeLoopFixture([truncatedCall('c1')]);
    const tool = fakeTool({ name: 'Write' });

    const result = await run(fixture, [tool]);

    expect(result.status).toBe('error');
    expect(result.error?.code).toBe('TOOL_INPUT_TRUNCATED');
    expect(result.steps).toBe(DEFAULT_MAX_TRUNCATED_TOOL_STEPS);
    // 每一步两次请求：原上限一次、放大一次。
    expect(fixture.transport.requests).toHaveLength(DEFAULT_MAX_TRUNCATED_TOOL_STEPS * 2);
    expect(tool.inputs).toEqual([]);
    expect(result.error?.message).toContain('最大输出长度');
  });

  /** **连续**才算：中间隔着一次成功的调用就清零。 */
  it('中间有一步写成了，计数清零，照常收尾', async () => {
    fixture = await makeLoopFixture([
      truncatedCall('c1'),
      truncatedCall('c1b'),
      truncatedCall('c2'),
      truncatedCall('c2b'),
      toolStep([{ callId: 'c3', name: 'Write', input: { path: 'a.md', content: '第一段' } }]),
      truncatedCall('c4'),
      truncatedCall('c4b'),
      truncatedCall('c5'),
      truncatedCall('c5b'),
      textStep('写好了。'),
    ]);

    const result = await run(fixture, [fakeTool({ name: 'Write' })]);

    expect(result.status).toBe('ok');
  });
});

describe('写完了但语法错：不是长度问题', () => {
  it('不放大重来、不计截断刹车，回话让它修语法而不是删减内容', async () => {
    fixture = await makeLoopFixture([
      syntaxErrorCall('c1'),
      syntaxErrorCall('c2'),
      syntaxErrorCall('c3'),
      syntaxErrorCall('c4'),
      textStep('我换个写法。'),
    ]);

    const result = await run(fixture, [fakeTool({ name: 'ask_user' })]);

    expect(result.status).toBe('ok');
    // 一步一次请求：没有放大重来。
    expect(fixture.transport.requests).toHaveLength(5);
    const [first] = toolResults(await fixture.records());
    expect(first?.output).toContain('语法错误');
    expect(first?.output).toContain('不要删减内容');
    expect(first?.output).not.toContain('截断');
  });

  /** 字符串里的裸换行是没有歧义的语法错误：直接修好，工具照常执行。 */
  it('字符串里直接敲了换行：修好后照常执行，模型感觉不到', async () => {
    fixture = await makeLoopFixture([
      {
        chunks: [
          { type: 'message_start', messageId: 'm-1' },
          { type: 'tool_call_start', callId: 'c1', name: 'ask_user' },
          {
            type: 'tool_call_input_delta',
            callId: 'c1',
            partialJson: '{"prompt":["第一段\n第二段"]}',
          },
          { type: 'tool_call_end', callId: 'c1' },
          { type: 'stop', reason: 'tool_use' },
          {
            type: 'usage',
            usage: { inputTokens: 10, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 },
          },
        ],
      },
      textStep('好'),
    ]);
    const tool = fakeTool({ name: 'ask_user' });

    await run(fixture, [tool]);

    expect(tool.inputs).toEqual([{ prompt: ['第一段\n第二段'] }]);
  });
});

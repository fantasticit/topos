/**
 * **工具入参被截断、原样重发、再被截断**——截断刹车（`loop/failure.ts` 的
 * `DEFAULT_MAX_TRUNCATED_TOOL_STEPS`）。
 *
 * ## 它补的是哪一种现场
 *
 * 长任务里模型要写一个大文件：先说一句"现在写入完整文件："，再发一个几十 KB 入参的
 * 调用，撞上本轮输出上限，JSON 没写完。循环把 `invalid-input` 回给它，它照旧说同一句
 * 话、发同一份入参，在同一个位置再断一次。入参残缺归 `invalid-call`、不计失败预算，
 * 于是这串重复没有任何刹车，一路烧到几千步的轮数上限——用户看到的是模型一遍遍重复
 * 同一句话，像模型退化。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_MAX_TRUNCATED_TOOL_STEPS } from '@/loop/failure';
import { runAgentLoop } from '@/loop/run';
import type { ModelStreamChunk } from '@/model/types';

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

const USAGE = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 一次"先说一句话、再发一个没写完的工具调用"的响应。 */
function truncatedCall(callId: string): ScriptedAttempt {
  const chunks: ModelStreamChunk[] = [
    { type: 'message_start', messageId: 'm-1' },
    { type: 'text_delta', text: '现在写入完整文件：' },
    { type: 'tool_call_start', callId, name: 'Write' },
    { type: 'tool_call_input_delta', callId, partialJson: '{"path":"a.md","content":"很长' },
    { type: 'tool_call_end', callId },
    { type: 'stop', reason: 'max_output_tokens' },
    { type: 'usage', usage: USAGE },
  ];
  return { chunks };
}

function run(fx: LoopFixture, tool: ReturnType<typeof fakeTool>) {
  return runAgentLoop({
    runId: 'run-truncated',
    log: fx.log,
    model: fx.model,
    modelName: 'test-model',
    tools: [tool],
    toolContext: fx.toolContext,
    events: fx.sink,
    maxTurns: 30,
    input: userInput('把报告写进 report.md'),
  });
}

describe('工具入参连续被截断', () => {
  it('连续撞满上限即终止，不再一路烧到轮数上限', async () => {
    // 脚本用尽后假传输层重复最后一项：模型"永远"发同一个残缺调用。
    fixture = await makeLoopFixture([truncatedCall('c1')]);
    const tool = fakeTool({ name: 'Write' });

    const result = await run(fixture, tool);

    expect(result.status).toBe('error');
    expect(result.error?.code).toBe('TOOL_INPUT_TRUNCATED');
    expect(result.steps).toBe(DEFAULT_MAX_TRUNCATED_TOOL_STEPS);
    // 残缺的调用一次都没执行过。
    expect(tool.inputs).toEqual([]);
    // 终态写给用户：要说出下一步能调哪一项。
    expect(result.error?.message).toContain('最大输出长度');
  });

  /**
   * **"被告知、改小"是正常轨迹**：截断两次之后改成分段写，这次运行照常收尾。
   * 刹车若收到 2 或改成一次即死，这条当场红。
   */
  it('截断两次之后改成分段写，照常收尾', async () => {
    fixture = await makeLoopFixture([
      truncatedCall('c1'),
      truncatedCall('c2'),
      toolStep([{ callId: 'c3', name: 'Write', input: { path: 'a.md', content: '第一段' } }]),
      textStep('写好了。'),
    ]);
    const tool = fakeTool({ name: 'Write' });

    const result = await run(fixture, tool);

    expect(result.status).toBe('ok');
    expect(tool.inputs).toHaveLength(1);
  });

  /** **连续**才算：中间隔着一次成功的调用就清零，不是累计到三次就死。 */
  it('中间有一次成功的调用，计数清零', async () => {
    fixture = await makeLoopFixture([
      truncatedCall('c1'),
      truncatedCall('c2'),
      toolStep([{ callId: 'c3', name: 'Write', input: { path: 'a.md', content: '第一段' } }]),
      truncatedCall('c4'),
      truncatedCall('c5'),
      textStep('写好了。'),
    ]);
    const tool = fakeTool({ name: 'Write' });

    const result = await run(fixture, tool);

    expect(result.status).toBe('ok');
  });
});

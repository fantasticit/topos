/**
 * 文本段的显式结束信号，以及运行开始事件里的运行标识（协议增补一与三）。
 *
 * 这两条都是**呈现层的架构纪律**在协议侧的落点：界面要把已完成的内容冻结进静态区
 * 以免长会话每帧重排，而"什么时候不会再变"必须由发送侧明说。推断出来的结束点
 * （消息标识变了 / 下一个工具开始 / 运行收尾）撑不起一条纪律——前者是可选字段，
 * 后两者都要求"再等一件别的事发生"，而那件事可能永远不来。
 *
 * 因此本文件的断言都咬在**顺序**上：结束事件必须在该段的最后一个增量之后、
 * 且在任何后续事件之前发出。只断言"有这么一条事件"是不够的，它证明不了任何东西。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { runAgentLoop } from '@/loop/run';
import type { AgentEvent } from '@/protocol/events';
import type { ModelStreamChunk, ModelUsage } from '@/model/types';
import type { Tool } from '@/tools/types';

import {
  fakeTool,
  makeLoopFixture,
  textStep,
  toolStep,
  userInput,
  type LoopFixture,
} from './support';
import type { ScriptedAttempt } from '../model/support';

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const USAGE: ModelUsage = {
  inputTokens: 10,
  outputTokens: 4,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

const tail: readonly ModelStreamChunk[] = [
  { type: 'stop', reason: 'end_turn' },
  { type: 'usage', usage: USAGE },
];

/** 一段**没有消息标识**的回答：端点不发 `message_start` 时就是这个形状。 */
function anonymousText(text: string): ScriptedAttempt {
  return { chunks: [{ type: 'text_delta', text }, ...tail] };
}

/** 先说一句再调工具：用来证明结束信号不是被 `tool.started` 顺带触发的。 */
function textThenTool(text: string, callId: string, name: string): ScriptedAttempt {
  return {
    chunks: [
      { type: 'message_start', messageId: 'm-1' },
      { type: 'text_delta', text },
      { type: 'tool_call_start', callId, name },
      { type: 'tool_call_end', callId },
      { type: 'stop', reason: 'tool_use' },
      { type: 'usage', usage: USAGE },
    ],
  };
}

/** 思考与回答两个通道各出一段。 */
function reasonedText(reasoning: string, text: string): ScriptedAttempt {
  return {
    chunks: [
      { type: 'message_start', messageId: 'm-1' },
      { type: 'reasoning_delta', text: reasoning },
      { type: 'text_delta', text },
      ...tail,
    ],
  };
}

interface Ran {
  readonly events: readonly AgentEvent[];
  readonly types: readonly string[];
}

async function run(
  attempts: readonly ScriptedAttempt[],
  tools: readonly Tool[] = [],
): Promise<Ran> {
  const current = await makeLoopFixture(attempts);
  fixture = current;
  await runAgentLoop({
    runId: 'run-seg',
    log: current.log,
    model: current.model,
    modelName: 'test-model',
    tools,
    toolContext: current.toolContext,
    events: current.sink,
    input: userInput('说点什么'),
  });
  return { events: current.events, types: current.events.map((event) => event.type) };
}

describe('loop/segments 文本段的显式结束', () => {
  it('一段文本输出完毕即发出结束事件，就在它的增量之后', async () => {
    const ran = await run([textStep('好了。')]);

    expect(ran.types).toEqual(['run.started', 'message.delta', 'message.end', 'run.finished']);
  });

  it('结束事件带着该段的通道与消息标识，界面据此定位要冻结哪一段', async () => {
    const ran = await run([textStep('好了。')]);

    expect(ran.events.find((event) => event.type === 'message.end')).toEqual({
      type: 'message.end',
      channel: 'answer',
      messageId: 'm-1',
    });
  });

  it('未携带消息标识的文本段同样有结束信号——匿名段不再只能靠推断', async () => {
    const ran = await run([anonymousText('好了。')]);
    const delta = ran.events.find((event) => event.type === 'message.delta');

    // 先证明这确实是一段匿名文本：增量上没有 messageId。
    expect(delta).toEqual({ type: 'message.delta', channel: 'answer', text: '好了。' });
    expect(ran.events.find((event) => event.type === 'message.end')).toEqual({
      type: 'message.end',
      channel: 'answer',
    });
  });

  it('结束信号不是被后续的工具开始顺带触发的：它先于 tool.started 到达', async () => {
    const ran = await run(
      [textThenTool('先查一下。', 'c-1', 'Probe'), textStep('查完了。')],
      [fakeTool({ name: 'Probe' })],
    );

    expect(ran.types).toEqual([
      'run.started',
      'message.delta',
      // `tool.pending` 落在**文本段收尾之前**，而这正是真实时序：模型吐完这段话
      // 就开始吐工具入参，而 `message.end` 要等整条流结束才敢发（在那之前无从
      // 判断后面还有没有文本）。本条要钉的语义没变——`message.end` 仍先于
      // `tool.started`，即它不是被工具开始顺带触发的。
      'tool.pending',
      'message.end',
      'tool.started',
      'tool.finished',
      'message.delta',
      'message.end',
      'run.finished',
    ]);
  });

  it('两个通道各自收尾，一段的结束不牵连另一段', async () => {
    const ran = await run([reasonedText('先想想。', '想好了。')]);

    expect(
      ran.events
        .filter((event) => event.type === 'message.end')
        .map((event) => (event.type === 'message.end' ? event.channel : '')),
    ).toEqual(['answer', 'reasoning']);
  });

  it('宿主根本没要事件时，收尾照常完成——结束信号不是运行的必经之路', async () => {
    const current = await makeLoopFixture([textStep('好了。')]);
    fixture = current;

    const result = await runAgentLoop({
      runId: 'run-seg',
      log: current.log,
      model: current.model,
      modelName: 'test-model',
      input: userInput('说点什么'),
    });

    expect(result.status).toBe('ok');
  });

  it('压根没有文本的一步不发结束事件——空段没有呈现价值', async () => {
    const ran = await run(
      [toolStep([{ callId: 'c-1', name: 'Probe' }]), textStep('好了。')],
      [fakeTool({ name: 'Probe' })],
    );

    expect(ran.types).toEqual([
      'run.started',
      // 一句话都不说、直接调工具的一步同样有 `tool.pending`——那正是它最该有的场合：
      // 这一步从头到尾没有任何文本，界面上的一切都取决于工具事件。
      'tool.pending',
      'tool.started',
      'tool.finished',
      'message.delta',
      'message.end',
      'run.finished',
    ]);
    // 本条要钉的是**没有空的 message.end**，与新增的入参信号无关。
    expect(ran.types.filter((type) => type === 'message.end')).toHaveLength(1);
  });
});

describe('loop/segments 运行开始事件的运行标识', () => {
  it('运行标识与会话标识都在事件本身上，视图层无需跨层取帧头', async () => {
    const ran = await run([textStep('好了。')]);

    expect(ran.events[0]).toEqual({
      type: 'run.started',
      runId: 'run-seg',
      sessionId: 'sess-loop',
    });
  });
});

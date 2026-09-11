import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '@topos/core/protocol';
import { externalReplayFrame, presentationRunId } from '@/presentation-frame.js';

/**
 * 运行标识决定「这一帧属于哪一轮回复」。判错了，文件卡片与正文会落到另一条回复下面，
 * 而屏幕上没有任何一处说得出为什么。
 */
describe('回放帧的运行标识', () => {
  it('产物事件的归属来自它自己的溯源，不从名称或定位符里猜', () => {
    const event: AgentEvent = {
      type: 'artifact.published',
      artifact: {
        id: 'artifact-1',
        name: 'note.md',
        kind: 'file',
        mediaType: 'text/markdown',
        bytes: 12,
        digest: 'sha256-abc',
        createdAt: 1,
        labels: [],
        origin: { runId: 'instruction-7' },
        locator: 'blob:instruction-9',
      },
    };

    expect(presentationRunId(event)).toBe('instruction-7');
  });

  it('工具调用标识按本插件构造的 instructionId:localId 取前一段', () => {
    const event = {
      type: 'tool.call.begin',
      callId: 'instruction-3:local-11',
      name: 'shell',
    } as unknown as AgentEvent;

    expect(presentationRunId(event)).toBe('instruction-3');
  });

  it('未知事件从 messageId 取轮次，而不是把整串当轮次', () => {
    const event = {
      type: '$unknown',
      unknownType: 'topos.external-agent.message',
      payload: { messageId: 'instruction-4:answer' },
    } as unknown as AgentEvent;

    expect(presentationRunId(event)).toBe('instruction-4');
  });

  it('既无溯源也无标识时不编一个轮次出来', () => {
    expect(presentationRunId({ type: 'message.end', messageId: 'm1', channel: 'answer' })).toBe(
      undefined,
    );
    expect(
      presentationRunId({
        type: '$unknown',
        unknownType: 'x',
        payload: { messageId: 7 },
      } as unknown as AgentEvent),
    ).toBe(undefined);
    expect(
      presentationRunId({ type: '$unknown', unknownType: 'x', payload: null } as AgentEvent),
    ).toBe(undefined);
  });
});

describe('回放帧包装', () => {
  it('带轮次时包成回放帧并原样携带被包的事件', () => {
    const inner: AgentEvent = { type: 'message.end', messageId: 'm1', channel: 'answer' };

    const framed = externalReplayFrame(inner, 'instruction-2');

    expect(framed).toEqual({
      type: '$unknown',
      unknownType: 'topos.external-agent.replay-frame',
      payload: {
        type: 'topos.external-agent.replay-frame',
        event: inner,
        runId: 'instruction-2',
      },
    });
  });

  it('没有轮次时原样放行，不产生一个 runId 为空的壳', () => {
    const inner: AgentEvent = { type: 'message.end', messageId: 'm1', channel: 'answer' };

    expect(externalReplayFrame(inner)).toBe(inner);
  });
});

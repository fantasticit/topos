import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '@topos/core/protocol';
import { presentationRunId } from '@/presentation-frame.js';

/**
 * 运行标识决定「这一帧属于哪一轮回复」。判错了，文件卡片与正文会落到另一条回复下面，
 * 而屏幕上没有任何一处说得出为什么。
 */
describe('回放帧的运行标识', () => {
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
      unknownType: 'plugin.fixture.speech',
      payload: { speech: { messageId: 'instruction-4:answer' } },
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
        payload: { speech: { messageId: 7 } },
      } as unknown as AgentEvent),
    ).toBe(undefined);
    expect(
      presentationRunId({ type: '$unknown', unknownType: 'x', payload: null } as AgentEvent),
    ).toBe(undefined);
  });
});

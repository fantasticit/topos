import { describe, expect, it } from 'vitest';
import {
  EXTERNAL_SPEECH_FRAME,
  externalMessageEvent,
  speakerOfTask,
} from '@/conversation-message.js';

/**
 * 这条事件是桌面端那一面唯一的具名消息载体：`external-presentation.ts` 与两条恢复路径
 * 都靠它把外部 Agent 的正文送上屏幕。**可选的那两格必须真的可选**——把 `channel`
 * 或 `status` 无条件写成 `undefined`，接收端就区分不出「没有思考通道」与「思考通道为空」。
 */
describe('外部 Agent 消息事件', () => {
  it('未指定通道与状态时不落这两个键，而不是落一个空值', () => {
    const event = externalMessageEvent('instruction-1:answer', 'Codex', '已完成', true);

    expect(event).toEqual({
      type: '$unknown',
      unknownType: EXTERNAL_SPEECH_FRAME,
      payload: {
        type: EXTERNAL_SPEECH_FRAME,
        speech: {
          messageId: 'instruction-1:answer',
          speaker: { name: 'Codex' },
          text: '已完成',
          done: true,
          replace: false,
        },
      },
    });
    const speech = (event.payload as { speech: object }).speech;
    expect(Object.keys(speech)).not.toContain('channel');
    expect(Object.keys(speech)).not.toContain('status');
  });

  it('思考通道与终态状态按原样带上，供接收端分流与收尾', () => {
    const event = externalMessageEvent(
      'instruction-2:think',
      'Claude Code',
      '正在阅读仓库',
      false,
      true,
      'cancelled',
      'thinking',
    );

    expect(event.payload).toEqual({
      type: EXTERNAL_SPEECH_FRAME,
      speech: {
        messageId: 'instruction-2:think',
        speaker: { name: 'Claude Code' },
        text: '正在阅读仓库',
        done: false,
        replace: true,
        channel: 'thinking',
        status: 'cancelled',
      },
    });
  });
});

describe('这一轮的发言者', () => {
  const task = {
    profile: { name: 'Claude Code', provider: 'claude' },
    directory: { cwd: '/repo' },
    previousDirectory: { cwd: '/repo/old' },
    turns: [{ id: 'i1', directory: { cwd: '/repo/turn' } }],
  } as never;

  it('这一轮的目录优先，退到上一轮、再退到任务目录；挂名只在成员任务上有', () => {
    expect(speakerOfTask(task, 'i1')).toEqual({
      name: 'Claude Code',
      product: 'claude',
      where: '/repo/turn',
    });
    expect(speakerOfTask(task, 'missing').where).toBe('/repo/old');
    expect(speakerOfTask({ ...(task as object), member: '复核' } as never).label).toBe('复核');
  });
});

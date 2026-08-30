import { describe, expect, it } from 'vitest';

import { messageRowsOf, participantRowsOf } from '@/ui/collaboration-commands.js';

describe('协作会话协议解析', () => {
  it('只接收结构完整的参与者，并保留活动状态', () => {
    expect(
      participantRowsOf([
        {
          participant: { kind: 'subagent', id: 'researcher', sessionId: 's--sub-researcher' },
          status: 'active',
        },
        { participant: { kind: 'unknown', id: 'bad', sessionId: 'bad' }, status: 'active' },
      ]),
    ).toEqual([
      {
        participant: { kind: 'subagent', id: 'researcher', sessionId: 's--sub-researcher' },
        status: 'active',
      },
    ]);
  });

  it('保留团队成员的专家与展示名称', () => {
    expect(
      participantRowsOf([
        {
          participant: {
            kind: 'member',
            id: 'topic-researcher',
            sessionId: 's--member-topic-researcher.p1',
            expert: 'researcher',
            displayName: '谭溯源',
          },
          status: 'active',
        },
      ]),
    ).toEqual([
      {
        participant: {
          kind: 'member',
          id: 'topic-researcher',
          sessionId: 's--member-topic-researcher.p1',
          expert: 'researcher',
          displayName: '谭溯源',
        },
        status: 'active',
      },
    ]);
  });

  it('丢弃缺少接收者或时刻的消息，不伪造聊天记录', () => {
    expect(
      messageRowsOf([
        {
          id: 'm1',
          from: { kind: 'user', id: 'user' },
          to: [{ kind: 'member', id: 'writer', sessionId: 's--member-writer.w1' }],
          body: '补充来源',
          createdAt: 100,
          status: 'delivered',
        },
        { id: 'm2', from: { kind: 'user', id: 'user' }, to: [], body: 'invalid' },
      ]),
    ).toHaveLength(1);
  });

  it('保留协作消息的完整消费生命周期', () => {
    const rows = messageRowsOf(
      ['queued', 'consumed', 'replied', 'completed-without-reply', 'failed'].map(
        (status, index) => ({
          id: `m${String(index)}`,
          from: { kind: 'user', id: 'user' },
          to: [{ kind: 'member', id: 'writer', sessionId: 's--member-writer.w1' }],
          body: '补充来源',
          createdAt: 100 + index,
          status,
        }),
      ),
    );

    expect(rows.map((row) => row.status)).toEqual([
      'queued',
      'consumed',
      'replied',
      'completed-without-reply',
      'failed',
    ]);
  });

  it('保留协议级回复关联，不依靠消息位置猜测', () => {
    expect(
      messageRowsOf([
        {
          id: 'reply-1',
          from: { kind: 'member', id: 'writer', sessionId: 'member-1' },
          to: [{ kind: 'root', id: 'root', sessionId: 'session-1' }],
          body: '阶段结果',
          replyTo: 'message-1',
          createdAt: 101,
          status: 'delivered',
        },
      ]),
    ).toMatchObject([{ id: 'reply-1', replyTo: 'message-1' }]);
  });
});

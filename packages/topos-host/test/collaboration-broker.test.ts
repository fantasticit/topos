import { describe, expect, it } from 'vitest';

import { collaborationAgentExtension, createCollaborationBroker } from '@/collaboration-broker.js';
import {
  collaborationHistoryOf,
  collaborationMessageStatusOf,
  collaborationParticipantStatusOf,
  collaborationRepliesOf,
  deliverCollaborationMessage,
  enrichSubagentParticipants,
  enrichTeamMemberParticipants,
  participantOfDerivedSession,
  interventionModelTextOf,
} from '@/collaboration.js';

describe('协作消息 broker', () => {
  it('只向活跃运行投递，并在下一轮边界认领消息', async () => {
    const broker = createCollaborationBroker();
    const extension = collaborationAgentExtension(broker);
    const installed = extension({
      run: { session: { sessionId: 'child-1', log: { records: async () => [] } } },
      config: {},
      suite: {},
    } as never);
    await installed?.prepare?.();
    const initial = [{ type: 'user.message', text: '原始任务' }] as const;
    let first = true;
    const claim = installed?.claim?.(() => {
      if (first) {
        first = false;
        return initial;
      }
      return [];
    });

    expect(broker.deliver('missing', { id: 'message-missing', text: '无人接收', at: 1 })).toBe(
      false,
    );
    expect(broker.available('child-1')).toBe(true);
    expect(broker.deliver('child-1', { id: 'message-1', text: '补充来源', at: 2 })).toBe(true);
    await expect(claim?.()).resolves.toEqual(initial);
    await expect(claim?.()).resolves.toEqual([
      {
        type: 'user.message',
        text: '补充来源',
        collaborationMessageId: 'message-1',
        at: 2,
      },
    ]);

    await installed?.settle?.();
    expect(broker.available('child-1')).toBe(false);
    expect(broker.deliver('child-1', { id: 'message-2', text: '已经结束', at: 3 })).toBe(false);
  });

  it('同一会话的并发运行不能抢走正在执行者的收件箱', async () => {
    const broker = createCollaborationBroker();
    const extension = collaborationAgentExtension(broker);
    const context = {
      run: { session: { sessionId: 'child-1', log: { records: async () => [] } } },
      config: {},
      suite: {},
    } as never;
    const primary = extension(context);
    const competing = extension(context);
    await primary?.prepare?.();
    await competing?.prepare?.();
    const primaryClaim = primary?.claim?.(async () => []);
    const competingClaim = competing?.claim?.(async () => []);

    expect(broker.deliver('child-1', { id: 'message-3', text: '安全边界后再读', at: 4 })).toBe(
      true,
    );
    await expect(competingClaim?.()).resolves.toEqual([]);
    await expect(primaryClaim?.()).resolves.toEqual([
      {
        type: 'user.message',
        text: '安全边界后再读',
        collaborationMessageId: 'message-3',
        at: 4,
      },
    ]);

    await competing?.settle?.();
    await primary?.settle?.();
  });

  it('最后一次安全边界已返回空后封口，不再伪装可投递', async () => {
    const broker = createCollaborationBroker();
    const extension = collaborationAgentExtension(broker);
    const installed = extension({
      run: { session: { sessionId: 'child-1', log: { records: async () => [] } } },
      config: {},
      suite: {},
    } as never);
    await installed?.prepare?.();
    const claim = installed?.claim?.(async () => []);

    await expect(claim?.()).resolves.toEqual([]);
    expect(broker.available('child-1')).toBe(false);
    expect(broker.deliver('child-1', { id: 'too-late', text: '太晚了', at: 5 })).toBe(false);
    await installed?.settle?.();
  });

  it('持久恢复与实时唤醒同时到达时，同一消息只认领一次', () => {
    const broker = createCollaborationBroker();
    const close = broker.open('child-1');
    const input = { id: 'message-1', text: '只处理一次', at: 6 };

    expect(broker.deliver('child-1', input)).toBe(true);
    expect(broker.deliver('child-1', input)).toBe(true);
    expect(broker.claim('child-1')).toEqual([
      {
        type: 'user.message',
        text: '只处理一次',
        collaborationMessageId: 'message-1',
        at: 6,
      },
    ]);
    close();
  });

  it('运行重启后从持久收件箱恢复未读消息，不重复消费已读消息', async () => {
    const broker = createCollaborationBroker();
    const extension = collaborationAgentExtension(broker);
    const installed = extension({
      run: {
        session: {
          sessionId: 'child-1',
          log: {
            records: async () => [
              {
                seq: 1,
                value: {
                  type: 'extension',
                  extType: 'topos.collaboration.inbox',
                  payload: { id: 'message-read', body: '已读', createdAt: 1 },
                },
              },
              {
                seq: 2,
                value: {
                  type: 'user.message',
                  text: '已读',
                  collaborationMessageId: 'message-read',
                  at: 1,
                },
              },
              {
                seq: 3,
                value: {
                  type: 'extension',
                  extType: 'topos.collaboration.inbox',
                  payload: { id: 'message-pending', body: '待读', createdAt: 2 },
                },
              },
              {
                seq: 4,
                value: {
                  type: 'extension',
                  extType: 'topos.collaboration.inbox',
                  payload: { id: 'message-cancelled', body: '已撤销', createdAt: 3 },
                },
              },
              {
                seq: 5,
                value: {
                  type: 'extension',
                  extType: 'topos.collaboration.inbox-cancelled',
                  payload: { messageId: 'message-cancelled' },
                },
              },
            ],
          },
        },
      },
      config: {},
      suite: {},
    } as never);

    await installed?.prepare?.();
    const claim = installed?.claim?.(async () => []);

    await expect(claim?.()).resolves.toEqual([
      {
        type: 'user.message',
        text: '待读',
        collaborationMessageId: 'message-pending',
        at: 2,
      },
    ]);
    await installed?.settle?.();
  });
});

describe('协作消息投递', () => {
  it('用户干预进入模型前携带类型和处理契约', () => {
    const text = interventionModelTextOf('adjust', '只使用最新数据');

    expect(text).not.toBe('只使用最新数据');
    expect(text).toContain('只使用最新数据');
    expect(text.length).toBeGreaterThan('只使用最新数据'.length);
  });

  it('先把消息写进父会话账本，再交给接收者的运行边界', async () => {
    const order: string[] = [];
    const message = await deliverCollaborationMessage({
      id: 'message-1',
      sessionId: 'parent-1',
      runId: 'run-1',
      from: { kind: 'user', id: 'user' },
      to: [{ kind: 'subagent', id: 'sub-1', sessionId: 'parent-1--sub-sub-1' }],
      body: '请补充数据来源',
      createdAt: 100,
      ledger: {
        append: async () => {
          order.push('ledger');
          return { from: 1, to: 1 };
        },
      } as never,
      recipients: new Map([
        [
          'parent-1--sub-sub-1',
          () => {
            order.push('recipient');
            return true;
          },
        ],
      ]),
    });

    expect(order).toEqual(['ledger', 'recipient', 'ledger']);
    expect(message.status).toBe('queued');
  });

  it('同一消息标识改了接收者或正文时拒绝且不投递', async () => {
    let deliveries = 0;
    const ledger = {
      records: async () =>
        [
          {
            seq: 1,
            value: {
              type: 'extension',
              extType: 'topos.collaboration.message',
              payload: {
                id: 'same',
                sessionId: 'parent-1',
                from: { kind: 'user', id: 'user' },
                to: [{ kind: 'subagent', id: 'a', sessionId: 'a' }],
                body: '原内容',
                intent: 'adjust',
                createdAt: 1,
                status: 'queued',
              },
            },
          },
        ] as never,
      append: async () => ({ from: 1, to: 1 }),
    };

    await expect(
      deliverCollaborationMessage({
        id: 'same',
        sessionId: 'parent-1',
        from: { kind: 'user', id: 'user' },
        to: [{ kind: 'subagent', id: 'b', sessionId: 'b' }],
        body: '不同内容',
        intent: 'redirect',
        createdAt: 2,
        ledger,
        recipients: new Map([
          [
            'b',
            () => {
              deliveries += 1;
              return true;
            },
          ],
        ]),
      }),
    ).rejects.toThrow('不同');
    expect(deliveries).toBe(0);
  });
});

describe('协作参与者状态', () => {
  it('最近一次运行已收场就不可投递；后续新运行开始后恢复可投递', () => {
    const settled = [
      { seq: 1, value: { type: 'run.model', runId: 'run-1', model: 'm' } },
      {
        seq: 2,
        value: {
          type: 'run.settled',
          runId: 'run-1',
          status: 'ok',
          usage: { inputTokens: 0, outputTokens: 0 },
          steps: 1,
        },
      },
    ] as never;

    expect(collaborationParticipantStatusOf(settled)).toBe('ended');
    expect(
      collaborationParticipantStatusOf([
        ...settled,
        { seq: 3, value: { type: 'run.model', runId: 'run-2', model: 'm' } },
      ] as never),
    ).toBe('active');
  });
});

describe('协作参与者', () => {
  it('只列父会话的直接子代，不把孙辈重复列进来', () => {
    expect(participantOfDerivedSession('parent--sub-agent-1', 'parent')).toMatchObject({
      kind: 'subagent',
      id: 'agent-1',
    });
    expect(participantOfDerivedSession('parent--member-writer.work-1', 'parent')).toMatchObject({
      kind: 'member',
    });
    expect(
      participantOfDerivedSession('parent--sub-agent-1--sub-agent-2', 'parent'),
    ).toBeUndefined();
  });

  it('用团队展示面补齐成员的专家名称', () => {
    expect(
      enrichTeamMemberParticipants(
        [
          {
            participant: {
              kind: 'member',
              id: 'topic-researcher.p1',
              sessionId: 'parent--member-topic-2dresearcher.p1',
            },
            status: 'active',
          },
        ],
        'parent',
        [
          {
            name: 'topic-researcher',
            expert: 'researcher',
            displayName: '谭溯源',
            profession: '课题研究员',
            role: 'member',
          },
        ],
      ),
    ).toMatchObject([
      {
        participant: {
          id: 'topic-researcher',
          expert: 'researcher',
          displayName: '谭溯源',
        },
      },
    ]);
  });

  it('用工作项账本补齐子 Agent 的专家名称', () => {
    expect(
      enrichSubagentParticipants(
        [
          {
            participant: {
              kind: 'subagent',
              id: 'sub-1',
              sessionId: 'parent--sub-sub-1',
            },
            status: 'active',
          },
        ],
        [
          {
            id: 'sub-1',
            assignee: {
              kind: 'extension',
              extKind: 'topos.subagent',
              params: { expert: 'topic-researcher', mode: 'one-shot' },
            },
          },
        ] as never,
      ),
    ).toMatchObject([{ participant: { expert: 'topic-researcher' } }]);
  });
});

describe('协作消息历史', () => {
  it('按投递事件折叠状态，正文只保留一份', () => {
    const messages = collaborationHistoryOf([
      {
        seq: 1,
        value: {
          type: 'extension',
          extType: 'topos.collaboration.message',
          payload: {
            id: 'message-1',
            sessionId: 'parent-1',
            from: { kind: 'user', id: 'user' },
            to: [{ kind: 'subagent', id: 'sub-1', sessionId: 'parent-1--sub-sub-1' }],
            body: '继续核对',
            createdAt: 100,
            status: 'queued',
          },
        },
      },
      {
        seq: 2,
        value: {
          type: 'extension',
          extType: 'topos.collaboration.delivery',
          payload: { messageId: 'message-1', status: 'delivered' },
        },
      },
    ] as never);

    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ body: '继续核对', status: 'delivered' });
  });

  it('把接收者在消息之后的下一条模型回复带回协作线程', () => {
    const outgoing = {
      id: 'message-1',
      sessionId: 'parent-1',
      from: { kind: 'user', id: 'user' },
      to: [{ kind: 'subagent', id: 'sub-1', sessionId: 'parent-1--sub-sub-1' }],
      body: '现在有什么进展？',
      createdAt: 100,
      status: 'delivered',
    } as const;

    expect(
      collaborationRepliesOf(outgoing, [
        { seq: 8, value: { type: 'assistant.message', text: '之前的过程' } },
        {
          seq: 9,
          value: {
            type: 'user.message',
            text: outgoing.body,
            collaborationMessageId: outgoing.id,
            at: 100,
          },
        },
        { seq: 10, value: { type: 'tool.result', callId: 'c1', name: 'x', output: 'ok' } },
        { seq: 11, value: { type: 'assistant.message', text: '已完成资料收集，正在整理。' } },
      ] as never),
    ).toMatchObject([
      {
        id: 'reply:message-1:11',
        body: '已完成资料收集，正在整理。',
        from: { kind: 'subagent', id: 'sub-1' },
      },
    ]);
  });

  it('明确区分待读、已读、已回复和无回复结束', () => {
    const outgoing = {
      id: 'message-1',
      sessionId: 'parent-1',
      from: { kind: 'user', id: 'user' },
      to: [{ kind: 'subagent', id: 'sub-1', sessionId: 'parent-1--sub-sub-1' }],
      body: '现在有什么进展？',
      createdAt: 100,
      status: 'queued',
    } as const;
    const consumed = [
      {
        seq: 9,
        value: {
          type: 'user.message',
          text: outgoing.body,
          collaborationMessageId: outgoing.id,
          at: 100,
        },
      },
    ] as never;

    expect(collaborationMessageStatusOf(outgoing, [])).toBe('queued');
    expect(collaborationMessageStatusOf(outgoing, consumed)).toBe('consumed');
    expect(
      collaborationMessageStatusOf(outgoing, [
        ...consumed,
        { seq: 10, value: { type: 'assistant.message', text: '正在整理' } },
      ] as never),
    ).toBe('replied');
    expect(
      collaborationMessageStatusOf(outgoing, [
        ...consumed,
        { seq: 10, value: { type: 'run.settled', runId: 'run-1' } },
      ] as never),
    ).toBe('completed-without-reply');
  });
});

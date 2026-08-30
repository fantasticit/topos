import { randomUUID } from 'node:crypto';

import type { Tool, ToolExtension, WorkspaceContext } from '@topos/core';
import { stringField, toolFailure } from '@topos/core/extension';

import { listCollaborationParticipants, sendAgentCollaborationMessage } from './collaboration.js';
import type { CollaborationBroker } from './collaboration-broker.js';

const INPUT_SCHEMA = {
  type: 'object' as const,
  properties: {
    action: {
      type: 'string' as const,
      enum: ['list', 'send'],
      description: 'list 查看可联系的参与者；send 发送消息。',
    },
    to: { type: 'string' as const, description: '接收者的 sessionId。' },
    message: { type: 'string' as const, description: '要发送的完整消息。' },
    replyTo: { type: 'string' as const, description: '回复用户干预时，填写原消息标识。' },
  },
  required: ['action'] as const,
};

export function collaborationToolExtension(input: {
  readonly workspace: WorkspaceContext;
  readonly parentSessionId: string;
  readonly broker: CollaborationBroker;
}): ToolExtension {
  return ({ run }): readonly Tool[] => [
    {
      name: 'agent_message',
      description:
        '查看当前任务中的其他 Agent，或向指定 Agent 发送协作指令。指令会持久记录，' +
        '并在接收者的下一个安全执行边界出现；不要用它进行无目的的闲聊。',
      inputSchema: INPUT_SCHEMA,
      async execute(raw): Promise<ReturnType<typeof toolFailure>> {
        const action = stringField(raw, 'action');
        if (action === 'list') {
          const participants = await listCollaborationParticipants(
            input.workspace,
            input.parentSessionId,
            input.broker,
          );
          const visible = [
            { participant: { kind: 'root', id: 'root', sessionId: input.parentSessionId } },
            ...participants,
          ].filter(
            (item) =>
              item.participant.sessionId !== run.session.sessionId &&
              input.broker.available(item.participant.sessionId),
          );
          return {
            ok: true,
            output:
              visible.length === 0
                ? '当前没有其他可联系的 Agent。'
                : visible
                    .map(
                      (item) =>
                        `${item.participant.id}\t${item.participant.kind}\t${item.participant.sessionId}`,
                    )
                    .join('\n'),
          };
        }
        if (action !== 'send') {
          return toolFailure('invalid-input', 'action 必须是 list 或 send。');
        }
        const to = stringField(raw, 'to');
        const message = stringField(raw, 'message');
        const replyTo = stringField(raw, 'replyTo');
        if (to === undefined || to === '' || message === undefined || message.trim() === '') {
          return toolFailure('invalid-input', '发送消息时必须提供 to 与非空 message。');
        }
        try {
          const sent = await sendAgentCollaborationMessage({
            workspace: input.workspace,
            sessionId: input.parentSessionId,
            senderSessionId: run.session.sessionId,
            targetSessionId: to,
            body: message,
            id: randomUUID(),
            now: Date.now(),
            runId: run.runId,
            ...(replyTo === undefined ? {} : { replyTo }),
            broker: input.broker,
          });
          return { ok: true, output: `协作指令已排队（${sent.id}）。` };
        } catch (error) {
          return toolFailure(
            'invalid-input',
            error instanceof Error ? error.message : '消息投递失败。',
          );
        }
      },
    },
  ];
}

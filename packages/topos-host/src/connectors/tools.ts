import type { InputResponder, Tool } from '@topos/core';
import type { ToposHost } from '../host.js';
import { connectorManagerFor } from './wiring.js';

export async function connectorTools(
  host: ToposHost,
  workspaceId: string,
  ask: InputResponder,
  signal: AbortSignal,
): Promise<readonly Tool[]> {
  const manager = connectorManagerFor(host);
  const targets = (await manager.list()).bindings.filter((one) => one.workspaceId === workspaceId);
  if (targets.length === 0) {
    return [];
  }
  return [
    {
      name: 'connector_send',
      description: `向已经绑定的消息会话发送文本；需在桌面端确认收件目标和正文。可用目标：${JSON.stringify(targets.map(({ id, conversation, group }) => ({ id, conversation, group })))}`,
      inputSchema: {
        type: 'object',
        properties: { target: { type: 'string' }, text: { type: 'string' } },
        required: ['target', 'text'],
      },
      execute: async (input) => {
        const value =
          typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
        const target = targets.find((one) => one.id === value.target);
        if (target === undefined || typeof value.text !== 'string') {
          return { ok: false, output: '请选择当前工作区已经绑定的收件目标，并提供文本。' };
        }
        const answer = await ask(
          {
            type: 'input',
            prompt: `确认发送消息至${target.group ? '群' : '成员'} ${target.conversation}：\n\n${value.text}`,
            choices: [
              { id: 'send', label: '发送消息' },
              { id: 'cancel', label: '取消' },
            ],
            allowCustom: false,
          },
          { signal },
        );
        if (answer.outcome !== 'answered' || answer.choiceId !== 'send') {
          return { ok: false, output: '消息未发送，请在桌面端完成确认。' };
        }
        const id = await manager.engine.queueDelivery(target.id, value.text);
        await manager.engine.flush();
        const delivery = (await manager.list()).deliveries.find((one) => one.id === id);
        return { ok: true, output: JSON.stringify({ deliveryId: id, state: delivery?.state }) };
      },
    },
  ];
}

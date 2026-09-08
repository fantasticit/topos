import type { InputResponder, Tool } from '@topos/core';
import type { Binding, ConnectorAttachment } from '@topos/plugin-assistant-channels';
import type { ToposHost } from '../host.js';
import { connectorAttachments, connectorFileRefs } from './files.js';
import { connectorManagerFor } from './wiring.js';

export async function connectorTools(
  host: ToposHost,
  workspaceId: string,
  ask: InputResponder,
  signal: AbortSignal,
  sessionId?: string,
): Promise<readonly Tool[]> {
  const manager = connectorManagerFor(host);
  const snapshot = await manager.list();
  const targets = snapshot.bindings.filter((one) => one.workspaceId === workspaceId);
  if (targets.length === 0) {
    return [];
  }
  return [
    {
      name: 'connector_send',
      description: `向已经绑定的消息会话发送文字或工作区文件。最终文字答复会自动回传当前会话，普通回复无需调用本工具。本工具用于主动发送消息或文件。回复当前外部消息会话无需再次确认；发送到其他目标仍需桌面端确认。files 填工作区内的文件路径。可用目标：${JSON.stringify(targets.map(({ id, conversation, group }) => ({ id, conversation, group })))}`,
      inputSchema: {
        type: 'object',
        properties: {
          target: { type: 'string' },
          text: { type: 'string' },
          files: {
            type: 'array',
            items: { type: 'string' },
            maxItems: 10,
          },
        },
        required: ['target'],
      },
      execute: async (input) => {
        const value =
          typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
        const selected = targets.find((one) => one.id === value.target);
        const target =
          targets.find(
            (one) =>
              one.sessionId === sessionId && selected !== undefined && sameRecipient(one, selected),
          ) ?? selected;
        const text = value.text === undefined ? '' : value.text;
        const files = connectorFileRefs(value.files);
        if (
          target === undefined ||
          typeof text !== 'string' ||
          files === undefined ||
          (text.trim() === '' && files.length === 0)
        ) {
          return { ok: false, output: '请选择当前工作区已经绑定的收件目标，并提供文字或文件。' };
        }
        const connection = snapshot.connections.find((one) => one.id === target.connectionId);
        const definition = snapshot.catalog.find((one) => one.id === connection?.provider);
        let attachments: readonly ConnectorAttachment[];
        try {
          attachments = await connectorAttachments(
            host,
            workspaceId,
            files,
            definition?.capabilities.media?.outbound ?? [],
          );
        } catch {
          return {
            ok: false,
            output:
              '附件未发送。请确认文件位于当前工作区、大小不超过 100 MB，且连接器支持该文件类型。',
          };
        }
        if (target.sessionId !== sessionId) {
          const answer = await ask(
            {
              type: 'input',
              prompt: `确认发送消息至${target.group ? '群' : '成员'} ${target.conversation}：\n\n${text}`,
              choices: [
                { id: 'send', label: '发送消息' },
                { id: 'cancel', label: '取消' },
              ],
              allowCustom: false,
            },
            { signal },
          );
          if (answer.outcome !== 'answered' || answer.choiceId !== 'send') {
            return { ok: false, output: '本次主动发送已取消。不要要求用户再次确认这次发送。' };
          }
        }
        const id = await manager.engine.queueDelivery(target.id, text, undefined, attachments);
        await manager.engine.flush();
        const delivery = (await manager.list()).deliveries.find((one) => one.id === id);
        return { ok: true, output: JSON.stringify({ deliveryId: id, state: delivery?.state }) };
      },
    },
  ];
}

function sameRecipient(left: Binding, right: Binding): boolean {
  return (
    left.connectionId === right.connectionId &&
    left.conversation === right.conversation &&
    left.sender === right.sender &&
    left.group === right.group
  );
}

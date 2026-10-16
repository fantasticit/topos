import type { InputResponder, Tool } from '@topos/plugin-node-api';

import type {
  Binding,
  Connection,
  ConnectorAttachment,
  ConnectorDefinition,
  DeliveryState,
} from './types.js';
import { outboundFileRefs } from './outbound-files.js';

export interface OutboundToolListing {
  readonly catalog: readonly ConnectorDefinition[];
  readonly connections: readonly Connection[];
  readonly bindings: readonly Binding[];
  readonly deliveries: readonly { readonly id: string; readonly state: DeliveryState }[];
}

export interface OutboundToolPort {
  list(): Promise<OutboundToolListing>;
  attachments(
    workspaceId: string,
    refs: readonly string[],
    supported: readonly ('image' | 'audio' | 'video' | 'file')[],
  ): Promise<readonly ConnectorAttachment[]>;
  queueDelivery(
    bindingId: string,
    text: string,
    deliveryId?: string,
    attachments?: readonly ConnectorAttachment[],
  ): Promise<string>;
  flush(): Promise<unknown>;
}

interface OutboundToolsOptions {
  readonly workspaceId: string;
  readonly sessionId?: string | undefined;
  readonly ask: InputResponder;
  readonly signal: AbortSignal;
  readonly port: OutboundToolPort;
}

interface OutboundToolsFromListingOptions extends OutboundToolsOptions {
  readonly listing: OutboundToolListing;
}

export async function createOutboundTools(options: OutboundToolsOptions): Promise<readonly Tool[]> {
  return createOutboundToolsFromListing({ ...options, listing: await options.port.list() });
}

export function createOutboundToolsFromListing(
  options: OutboundToolsFromListingOptions,
): readonly Tool[] {
  const { workspaceId, sessionId, ask, signal, port, listing: snapshot } = options;
  const targets = snapshot.bindings.filter((one) => one.workspaceId === workspaceId);
  if (targets.length === 0) {
    return [];
  }
  return [
    {
      name: 'connector_send',
      uiPresentation: { title: '发送消息', tone: 'blue', icon: 'messages-square' },
      description: outboundToolDescription(targets, sessionId),
      inputSchema: {
        type: 'object',
        properties: {
          target: { type: 'string' },
          text: { type: 'string' },
          files: { type: 'array', items: { type: 'string' }, maxItems: 10 },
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
        const files = outboundFileRefs(value.files);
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
          attachments = await port.attachments(
            workspaceId,
            files,
            definition?.capabilities.media?.outbound ?? [],
          );
        } catch (error) {
          return { ok: false, output: outboundAttachmentFailure(error) };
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
            return { ok: false, output: '用户取消了本次发送。不要再次请求确认。' };
          }
        }
        const id = await port.queueDelivery(target.id, text, undefined, attachments);
        await port.flush();
        const delivery = (await port.list()).deliveries.find((one) => one.id === id);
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

export function outboundToolDescription(
  targets: readonly Binding[],
  sessionId: string | undefined,
): string {
  const listed = targets.map(({ id, conversation, group, sessionId: bound }) => ({
    id,
    conversation,
    group,
    current: bound === sessionId,
  }));
  return (
    '向已绑定的消息会话主动发送文字或文件。' +
    '最终文字答复会自动回传来源会话，普通回复不需要本工具。' +
    '标着 current 的目标是本次对话的来源：要让对方收到文件或中途消息，发往它，不需确认。' +
    '发往其他目标需用户确认。' +
    `files 填工作区内的文件路径。可用目标：${JSON.stringify(listed)}`
  );
}

export function outboundAttachmentFailure(error: unknown): string {
  return (
    '附件未发送。请确认文件位于当前工作区、大小不超过 100 MB，且连接器支持该文件类型，然后重试。' +
    `原因：${error instanceof Error ? error.message : String(error)}`
  );
}

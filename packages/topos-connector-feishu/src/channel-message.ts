import type { InboundMessage } from '@topos/plugin-assistant-channels';

function record(raw: unknown): Record<string, unknown> {
  return typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
}

/** 飞书插件只接收用户文字消息；群聊必须明确提及当前机器人。 */
export function feishuMessageOf(raw: unknown, botId: string): InboundMessage | undefined {
  const event = record(raw);
  const sender = record(event.sender);
  const message = record(event.message);
  const senderId = record(sender.sender_id).open_id;
  if (
    sender.sender_type !== 'user' ||
    typeof senderId !== 'string' ||
    typeof message.message_id !== 'string' ||
    typeof message.chat_id !== 'string' ||
    !['p2p', 'group'].includes(String(message.chat_type)) ||
    message.message_type !== 'text' ||
    typeof message.content !== 'string'
  ) {
    return undefined;
  }
  let text: unknown;
  try {
    text = record(JSON.parse(message.content)).text;
  } catch {
    return undefined;
  }
  if (typeof text !== 'string') {
    return undefined;
  }
  let content = text;
  const mentions = Array.isArray(message.mentions) ? message.mentions.map(record) : [];
  const own = mentions.filter((one) => record(one.id).open_id === botId);
  for (const mention of own) {
    if (typeof mention.key === 'string') {
      content = content.split(mention.key).join('');
    }
  }
  const receivedAt = Number(message.create_time);
  if (!Number.isSafeInteger(receivedAt) || receivedAt <= 0) {
    return undefined;
  }
  return {
    id: message.message_id,
    conversation: message.chat_id,
    sender: senderId,
    text: content.trim(),
    group: message.chat_type === 'group',
    mentioned: own.length > 0,
    receivedAt,
  };
}

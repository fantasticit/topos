import type { InboundMessage } from '@topos/plugin-assistant-channels/transport';
export const TOPIC = '/v1.0/im/bot/messages/get';
export async function receiveEnvelope(
  raw: string,
  current: WebSocket,
  push: (message: InboundMessage) => Promise<void>,
) {
  const frame = JSON.parse(raw) as {
    type?: string;
    headers?: { messageId?: string; topic?: string };
    data?: string;
  };
  const messageId = frame.headers?.messageId;
  if (frame.type === 'SYSTEM' && frame.headers?.topic === 'disconnect') {
    current.close();
    return;
  }
  if (frame.type === 'CALLBACK' && frame.headers?.topic === TOPIC) {
    const event = JSON.parse(frame.data ?? '{}') as {
      msgId?: string;
      senderStaffId?: string;
      conversationId?: string;
      conversationType?: string;
      isInAtList?: boolean;
      text?: { content?: string };
      senderNick?: string;
    };
    if (event.msgId && event.senderStaffId && event.conversationId && event.text?.content) {
      await push({
        id: event.msgId,
        sender: event.senderStaffId,
        conversation: event.conversationId,
        text: event.text.content,
        group: event.conversationType === '2',
        mentioned: event.isInAtList === true,
      });
    }
  }
  if (messageId) {
    current.send(
      JSON.stringify({
        code: 200,
        headers: { contentType: 'application/json', messageId },
        message: 'OK',
        data:
          frame.type === 'SYSTEM'
            ? frame.data
            : JSON.stringify({ response: { status: 'SUCCESS' } }),
      }),
    );
  }
}

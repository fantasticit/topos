import type { InboundMessage } from '@topos/plugin-assistant-channels/transport';
export async function receiveEnvelope(
  raw: string,
  current: WebSocket,
  push: (message: InboundMessage) => Promise<void>,
) {
  const envelope = JSON.parse(raw) as {
    envelope_id?: string;
    type?: string;
    payload?: {
      event_id?: string;
      event?: {
        type?: string;
        subtype?: string;
        bot_id?: string;
        user?: string;
        channel?: string;
        channel_type?: string;
        text?: string;
        ts?: string;
        thread_ts?: string;
      };
    };
  };
  const event = envelope.payload?.event;
  if (
    event?.user &&
    event.channel &&
    event.text &&
    !event.bot_id &&
    !event.subtype &&
    ['message', 'app_mention'].includes(event.type ?? '')
  ) {
    await push({
      id: envelope.payload?.event_id ?? envelope.envelope_id ?? event.ts ?? '',
      sender: event.user,
      conversation: event.channel,
      text: event.text,
      group: event.channel_type !== 'im',
      mentioned: event.type === 'app_mention',
      context: event.thread_ts ?? event.ts ?? '',
    });
  }
  if (envelope.envelope_id) {
    current.send(JSON.stringify({ envelope_id: envelope.envelope_id }));
  }
  if (envelope.type === 'disconnect') {
    current.close();
  }
}

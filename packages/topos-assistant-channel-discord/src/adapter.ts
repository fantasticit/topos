import { GatewayProtocol } from './gateway.js';
import {
  channelJson,
  createSocketConnector,
  openChannelSocket,
  ConnectorAuthenticationError,
  type ConnectorAdapterContext,
  type ChannelSocketFactory,
} from '@topos/plugin-assistant-channels/transport';
import { DEFINITION } from './definition.js';
export function createAdapter(
  context: ConnectorAdapterContext,
  fetchImpl: typeof fetch = fetch,
  socketFactory?: ChannelSocketFactory,
) {
  const api = async (
    token: string | undefined,
    endpoint: string,
    body: unknown,
    signal: AbortSignal,
    sending = false,
  ) => {
    if (!token) {
      throw new ConnectorAuthenticationError();
    }
    return channelJson(
      fetchImpl,
      `https://discord.com/api/v10/${endpoint}`,
      body,
      { Authorization: `Bot ${token}` },
      signal,
      sending,
    );
  };
  return createSocketConnector(
    DEFINITION,
    context,
    async (credential, push, disconnected, signal) => {
      const identity = await api(credential.token, 'users/@me', undefined, signal);
      const gateway = await api(credential.token, 'gateway/bot', undefined, signal);
      const url = new URL(String(gateway.url));
      if (!url.hostname.endsWith('.discord.gg') && url.hostname !== 'gateway.discord.gg') {
        throw new Error('CONNECTOR_SOCKET_URL_INVALID');
      }
      url.searchParams.set('v', '10');
      url.searchParams.set('encoding', 'json');
      const protocol = new GatewayProtocol(credential.token!, String(identity.id), push);
      const socket = await openChannelSocket(
        url.href,
        (raw, current) => protocol.receive(raw, current),
        signal,
        socketFactory,
      );
      await protocol.wait(socket, signal, disconnected);
      const abort = () => socket.close();
      return { account: String(identity.id), close: abort };
    },
    async (credential, target, text, messageContext, signal) => {
      await api(
        credential.token,
        `channels/${encodeURIComponent(target.conversation)}/messages`,
        {
          content: text,
          allowed_mentions: { parse: [] },
          ...(messageContext
            ? { message_reference: { message_id: messageContext, fail_if_not_exists: false } }
            : {}),
        },
        signal,
        true,
      );
    },
  );
}

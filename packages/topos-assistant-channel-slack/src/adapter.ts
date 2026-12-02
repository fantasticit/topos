import { receiveEnvelope } from './envelope.js';
import {
  channelJson,
  createSocketConnector,
  openChannelSocket,
  ConnectorAuthenticationError,
  type ConnectorAdapterContext,
  type Credential,
  type ChannelSocketFactory,
} from '@topos/plugin-assistant-channels/transport';
import { DEFINITION } from './definition.js';
export function createAdapter(
  context: ConnectorAdapterContext,
  fetchImpl: typeof fetch = fetch,
  socketFactory?: ChannelSocketFactory,
) {
  const api = async (
    method: string,
    token: string | undefined,
    body: unknown,
    signal: AbortSignal,
    sending = false,
  ) => {
    if (!token) {
      throw new ConnectorAuthenticationError();
    }
    const result = await channelJson(
      fetchImpl,
      `https://slack.com/api/${method}`,
      body,
      { Authorization: `Bearer ${token}` },
      signal,
      sending,
    );
    if (result.ok !== true) {
      throw new ConnectorAuthenticationError();
    }
    return result;
  };
  return createSocketConnector(
    DEFINITION,
    context,
    async (credential, push, disconnected, signal) => {
      const identity = await api('auth.test', credential.token, {}, signal);
      const connection = await api('apps.connections.open', credential.appToken, {}, signal);
      const url = new URL(String(connection.url));
      if (!url.hostname.endsWith('.slack.com')) {
        throw new Error('CONNECTOR_SOCKET_URL_INVALID');
      }
      const socket = await openChannelSocket(
        url.href,
        (raw, current) => receiveEnvelope(raw, current, push),
        signal,
        socketFactory,
      );
      socket.addEventListener('close', disconnected, { once: true });
      const abort = () => socket.close();
      signal.addEventListener('abort', abort, { once: true });
      socket.addEventListener('close', () => signal.removeEventListener('abort', abort), {
        once: true,
      });
      return { account: `${String(identity.team_id)}:${String(identity.user_id)}`, close: abort };
    },
    async (credential: Credential, target, text, messageContext, signal) => {
      await api(
        'chat.postMessage',
        credential.token,
        {
          channel: target.conversation,
          text,
          ...(messageContext ? { thread_ts: messageContext } : {}),
        },
        signal,
        true,
      );
    },
  );
}

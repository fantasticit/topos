import { receiveEnvelope, TOPIC } from './envelope.js';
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
  const token = async (credential: Credential, signal: AbortSignal) => {
    if (!credential.clientId || !credential.clientSecret) {
      throw new ConnectorAuthenticationError();
    }
    const result = await channelJson(
      fetchImpl,
      'https://api.dingtalk.com/v1.0/oauth2/accessToken',
      { appKey: credential.clientId, appSecret: credential.clientSecret },
      {},
      signal,
    );
    if (typeof result.accessToken !== 'string') {
      throw new ConnectorAuthenticationError();
    }
    return result.accessToken;
  };
  return createSocketConnector(
    DEFINITION,
    context,
    async (credential, push, disconnected, signal) => {
      await token(credential, signal);
      const connection = await channelJson(
        fetchImpl,
        'https://api.dingtalk.com/v1.0/gateway/connections/open',
        {
          clientId: credential.clientId,
          clientSecret: credential.clientSecret,
          subscriptions: [{ type: 'CALLBACK', topic: TOPIC }],
          ua: 'Topos',
          localIp: '',
        },
        {},
        signal,
      );
      const url = new URL(String(connection.endpoint));
      if (!url.hostname.endsWith('.dingtalk.com')) {
        throw new Error('CONNECTOR_SOCKET_URL_INVALID');
      }
      url.searchParams.set('ticket', String(connection.ticket));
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
      return { account: credential.clientId!, close: abort };
    },
    async (credential, target, text, _messageContext, signal) => {
      const accessToken = await token(credential, signal);
      const body = {
        robotCode: credential.clientId,
        msgKey: 'sampleText',
        msgParam: JSON.stringify({ content: text }),
        ...(target.group
          ? { openConversationId: target.conversation }
          : { userIds: [target.sender] }),
      };
      await channelJson(
        fetchImpl,
        `https://api.dingtalk.com/v1.0/robot/${target.group ? 'groupMessages/send' : 'oToMessages/batchSend'}`,
        body,
        { 'x-acs-dingtalk-access-token': accessToken },
        signal,
        true,
      );
    },
  );
}

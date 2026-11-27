import { createHash } from 'node:crypto';
import { createDurableInbox } from './durable-inbox.js';
import { confirmedAuth } from './channel-http.js';
import type { InboundMessage } from './inbox.js';
import type {
  ConnectorAdapter,
  ConnectorAdapterContext,
  ConnectorDefinition,
  Credential,
  SendTarget,
} from './types.js';
interface SocketConnection {
  readonly account: string;
  close(): void;
}
type Connect = (
  credential: Credential,
  push: (message: InboundMessage) => Promise<void>,
  disconnected: () => void,
  signal: AbortSignal,
) => Promise<SocketConnection>;
type Send = (
  credential: Credential,
  target: SendTarget,
  text: string,
  context: string | undefined,
  signal: AbortSignal,
) => Promise<void>;

/** 提供方拥有协议，公共帮助器只负责连接独占、持久收件与关闭。 */
export function createSocketConnector(
  definition: ConnectorDefinition,
  context: ConnectorAdapterContext,
  connect: Connect,
  send: Send,
): ConnectorAdapter {
  const channels = new Map<
    string,
    {
      inbox: ReturnType<typeof createDurableInbox>;
      connection: Promise<SocketConnection>;
      abort: AbortController;
    }
  >();
  const keyOf = (credential: Credential) =>
    createHash('sha256')
      .update(JSON.stringify(Object.entries(credential).sort()))
      .digest('hex');
  const channelOf = (credential: Credential, signal: AbortSignal) => {
    signal.throwIfAborted();
    const key = keyOf(credential);
    const old = channels.get(key);
    if (old) {
      return old;
    }
    if (!context.documents || !context.documentNamespace) {
      throw new Error('CONNECTOR_STORAGE_UNAVAILABLE');
    }
    const inbox = createDurableInbox(context.documents, `${context.documentNamespace}/${key}.json`);
    const abort = new AbortController();
    const stopped = () => {
      inbox.close();
      if (channels.get(key)?.inbox === inbox) {
        channels.delete(key);
      }
      abort.abort();
    };
    const combined = AbortSignal.any([signal, abort.signal]);
    const connection = connect(credential, inbox.push, stopped, combined).catch((error) => {
      stopped();
      throw error;
    });
    const channel = { inbox, connection, abort };
    channels.set(key, channel);
    return channel;
  };
  return {
    definition,
    textLimit: 4000,
    async authorize(id, credential, signal) {
      const channel = channelOf(credential, signal);
      const connection = await channel.connection;
      if (signal.aborted) {
        channel.abort.abort();
        connection.close();
        signal.throwIfAborted();
      }
      return confirmedAuth(id, definition.id, credential, connection.account);
    },
    async receive(credential, cursor, signal) {
      const channel = channelOf(credential, signal);
      await channel.connection;
      return channel.inbox.receive(cursor, signal);
    },
    async send(credential, target, text, messageContext, signal, attachments) {
      if (attachments?.length) {
        throw new Error('CONNECTOR_MEDIA_UNSUPPORTED');
      }
      await send(credential, target, text, messageContext, signal);
    },
    close(credential) {
      const key = keyOf(credential);
      const channel = channels.get(key);
      if (!channel) {
        return;
      }
      channels.delete(key);
      channel.abort.abort();
      channel.inbox.close();
      void channel.connection.then(
        (connection) => connection.close(),
        () => undefined,
      );
    },
  };
}

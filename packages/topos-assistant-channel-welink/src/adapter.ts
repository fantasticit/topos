import { createHash } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import {
  ConnectorAuthenticationError,
  DeliveryError,
  type ConnectorAdapter,
  type ConnectorDefinition,
  type Credential,
} from '@topos/plugin-assistant-channels';
import { authorize, baseOf, environmentOf } from './auth.js';
import { Gateway } from './gateway.js';
import { WELINK_ICON } from './icon.js';
import { GatewayInbox } from './inbox.js';
import { sessionFromContext } from './messages.js';

const definition: ConnectorDefinition = {
  id: 'welink',
  name: 'WeLink',
  description: '通过 WeLink 扫码连接助理，接收任务与回复。',
  auth: 'qr',
  icon: WELINK_ICON,
  setup: {
    title: '接入 WeLink 助手',
    instructions: '在 WeLink 中扫描二维码并完成授权。',
    credentialFields: [],
    senderMode: 'allowlist',
  },
  capabilities: { receiveTasks: true, reply: true, sendProactive: 'conditional', groups: true },
};

interface AdapterOptions {
  fetcher?: typeof fetch;
  apiUrl?: string;
  gatewayUrl?: string;
  handshakeMs?: number;
  heartbeatMs?: number;
}

interface Connection {
  inbox: GatewayInbox;
  gateway?: Gateway;
}

function macAddress(): string {
  const interfaces = Object.values(networkInterfaces()).flatMap((rows) => rows ?? []);
  return interfaces.find((row) => !row.internal && row.mac !== '00:00:00:00:00:00')?.mac ?? '';
}

// 旧版扫码保存了网关地址。用其存在性识别已有连接，拨号仍只走受信任的环境地址。
function isLegacy(credential: Credential): boolean {
  return credential.gatewayUrl !== undefined;
}

function keyOf(credential: Credential): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        credential.ak,
        credential.sk,
        environmentOf(credential),
        isLegacy(credential),
      ]),
    )
    .digest('hex');
}

function untilReady(gateway: Gateway, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    void gateway.ready.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', onAbort);
    });
  });
}

export function createWelinkAdapter(options: AdapterOptions = {}): ConnectorAdapter {
  const connections = new Map<string, Connection>();
  const open = (credential: Credential) => {
    const { ak, sk } = credential;
    if (!ak || !sk) {
      throw new ConnectorAuthenticationError();
    }
    const key = keyOf(credential);
    const entry = connections.get(key) ?? { inbox: new GatewayInbox() };
    if (entry.gateway === undefined || entry.gateway.signal.aborted) {
      const base = baseOf(environmentOf(credential)).replace(/^https:/u, 'wss:');
      entry.gateway = new Gateway({
        url: options.gatewayUrl ?? `${base}/appstore-gateway/ws/agent`,
        ak,
        sk,
        mac: macAddress(),
        inbox: entry.inbox,
        legacy: isLegacy(credential),
        ...(options.handshakeMs === undefined ? {} : { handshakeMs: options.handshakeMs }),
        ...(options.heartbeatMs === undefined ? {} : { heartbeatMs: options.heartbeatMs }),
      });
      connections.set(key, entry);
    }
    return { inbox: entry.inbox, gateway: entry.gateway };
  };
  return {
    definition,
    textLimit: 4000,
    authorize: (id, credential, signal) =>
      authorize(options.fetcher, macAddress(), id, credential, signal, options.apiUrl),
    async receive(credential, cursor, signal) {
      signal.throwIfAborted();
      const { inbox, gateway } = open(credential);
      gateway.bindReceiver(signal);
      await untilReady(gateway, signal);
      return inbox.receive(cursor, signal, gateway.signal);
    },
    async send(credential, target, text, context, signal) {
      signal.throwIfAborted();
      if (context === undefined || context === '') {
        throw new DeliveryError('waiting-user');
      }
      const session =
        sessionFromContext(context) ?? (isLegacy(credential) ? target.conversation : undefined);
      if (session === undefined) {
        throw new DeliveryError('waiting-user');
      }
      const { gateway } = open(credential);
      try {
        await untilReady(gateway, signal);
      } catch (error) {
        if (error instanceof ConnectorAuthenticationError) {
          throw error;
        }
        throw new DeliveryError('retryable');
      }
      await gateway.send(session, text, signal);
    },
    close(credential) {
      const key = keyOf(credential);
      connections.get(key)?.gateway?.close();
      connections.delete(key);
    },
  };
}

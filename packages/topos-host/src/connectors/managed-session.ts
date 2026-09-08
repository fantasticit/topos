import { HostError } from '../errors.js';
import { resolve } from 'node:path';
import type {
  McpClientFactory,
  McpClientFactoryOptions,
  McpClientSession,
  McpServerConfig,
} from '@topos/plugin-mcp';

interface Lease {
  abort: AbortController;
  finished: Promise<void>;
}
const generations = new Map<string, number>();
const sessions = new Map<string, Set<Lease>>();
const keyOf = (root: string, id: string): string => JSON.stringify([resolve(root), id]);

export function managedGeneration(root: string, id: string): number {
  return generations.get(keyOf(root, id)) ?? 0;
}

export function assertManagedGeneration(root: string, id: string, generation: number): void {
  if (managedGeneration(root, id) !== generation) {
    throw new HostError('MCP_CONFIG_CHANGED', '连接操作已取消，请重新测试。');
  }
}

/** 停用或移除连接时，同时取消登录与在途连接，避免旧进程继续使用凭据。 */
export async function closeManagedSessions(root: string, id: string): Promise<void> {
  generations.set(keyOf(root, id), managedGeneration(root, id) + 1);
  const leases = [...(sessions.get(keyOf(root, id)) ?? [])];
  for (const lease of leases) {
    lease.abort.abort(new Error('连接器已停用或移除。'));
  }
  await Promise.all(leases.map((lease) => lease.finished));
}

export async function openManagedSession(
  root: string,
  server: McpServerConfig,
  options: McpClientFactoryOptions,
  factory: McpClientFactory,
): Promise<McpClientSession> {
  const key = keyOf(root, server.id);
  const active = sessions.get(key) ?? new Set<Lease>();
  sessions.set(key, active);
  let finish!: () => void;
  const lease: Lease = {
    abort: new AbortController(),
    finished: new Promise((resolve) => {
      finish = resolve;
    }),
  };
  active.add(lease);
  const signal = AbortSignal.any([
    lease.abort.signal,
    ...(options.signal === undefined ? [] : [options.signal]),
  ]);
  const release = () => {
    active.delete(lease);
    if (active.size === 0) {
      sessions.delete(key);
    }
    finish();
  };
  let close: (() => Promise<void>) | undefined;
  try {
    const client = await factory(server, { ...options, signal });
    let closing: Promise<void> | undefined;
    close = () => (closing ??= client.close().finally(release));
    const abort = () => {
      void close?.().catch(() => undefined);
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) {
      await close();
      throw signal.reason;
    }
    return {
      ...client,
      listTools: async () => {
        signal.throwIfAborted();
        if (closing) {
          throw new Error('连接器会话已关闭。');
        }
        return client.listTools();
      },
      callTool: async (name, args, requested) => {
        signal.throwIfAborted();
        if (closing) {
          throw new Error('连接器会话已关闭。');
        }
        const active = AbortSignal.any([signal, ...(requested ? [requested] : [])]);
        active.throwIfAborted();
        return client.callTool(name, args, active);
      },
      close: async () => {
        signal.removeEventListener('abort', abort);
        await close?.();
      },
    };
  } catch (error) {
    release();
    throw error;
  }
}

import { randomUUID } from 'node:crypto';
import type { StorageSessionRef } from '@topos/plugin-node-api';
import type { ToposHost } from '../host.js';
import { HostError } from '../errors.js';
import { storageKey } from './preferences.js';

interface Protection {
  readonly revision: number;
  readonly complete: boolean;
  readonly refs: readonly StorageSessionRef[];
}
const connections = new WeakMap<ToposHost, Map<AbortSignal, Protection>>();
/** 连接先登记未知状态；未发布保护快照的窗口会阻止自动归档与历史清理。 */
export function registerStorageProtectionConnection(host: ToposHost, signal: AbortSignal): void {
  let owned = connections.get(host);
  if (!owned) {
    owned = new Map();
    connections.set(host, owned);
  }
  owned.set(signal, { revision: -1, complete: false, refs: [] });
  signal.addEventListener(
    'abort',
    () => {
      owned.delete(signal);
    },
    { once: true },
  );
}
export async function publishStorageProtection(
  host: ToposHost,
  signal: AbortSignal | undefined,
  params: Record<string, unknown>,
) {
  const owned = connections.get(host);
  const previous = signal === undefined ? undefined : owned?.get(signal);
  if (
    !previous ||
    !signal ||
    !Number.isSafeInteger(params.revision) ||
    (params.revision as number) <= previous.revision ||
    typeof params.complete !== 'boolean' ||
    !Array.isArray(params.refs) ||
    params.refs.length > 10_000
  ) {
    throw new HostError('STORAGE_PROTECTION', '任务保留状态无法确认，请重新连接后重试。');
  }
  const refs = params.refs as StorageSessionRef[];
  for (const ref of refs) {
    host.process.layout.session(host.userId, ref.workspaceId, ref.sessionId);
  }
  const snapshot = { revision: params.revision as number, complete: params.complete, refs };
  // 先持久保留，再允许当前连接通过保护闸；断连不丢失已发布的草稿或置顶保护。
  const source =
    typeof params.source === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(params.source)
      ? params.source
      : randomUUID();
  await host.process.docs.write(
    storageKey(host.userId, 'protection', `${source}.json`),
    JSON.stringify(snapshot),
  );
  if (!signal.aborted) {
    owned!.set(signal, snapshot);
  }
  return { revision: snapshot.revision };
}
export async function protectionSnapshot(
  host: ToposHost,
): Promise<{ complete: boolean; refs: readonly StorageSessionRef[] }> {
  const all = [...(connections.get(host)?.values() ?? [])];
  for (const key of await host.process.docs.list(storageKey(host.userId, 'protection'))) {
    const raw = await host.process.docs.read(key);
    if (!raw) {
      continue;
    }
    try {
      const snapshot = JSON.parse(raw) as Protection;
      if (typeof snapshot.complete !== 'boolean' || !Array.isArray(snapshot.refs)) {
        throw new Error();
      }
      for (const ref of snapshot.refs) {
        host.process.layout.session(host.userId, ref.workspaceId, ref.sessionId);
      }
      all.push(snapshot);
    } catch {
      return { complete: false, refs: [] };
    }
  }
  return { complete: all.every((item) => item.complete), refs: all.flatMap((item) => item.refs) };
}

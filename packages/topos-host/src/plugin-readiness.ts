/**
 * 插件自报就绪状态（`openspec/changes/topos-plugin-readiness-status`）：`plugin.list` 替每个启用中、
 * 且在清单里登记了 `declares.readiness` 的插件调一次它自己的 control，把答复里那句话并进卡片的
 * `needsConfig`。
 *
 * **平台不解释答复**：差的是外部程序、服务器配置还是密钥，全由插件判断、措辞。这里只管三件事：
 * 走与 `plugin.call` 同一条路（同样的启用、归属、声明与在途账本检查）、有界等待、认不出就当不知道。
 *
 * **不知道不等于就绪**，但也不替插件编一句话：超时、抛错、答复形状不对时这一格什么都不写，
 * 下一次列表再问。插件自己负责让答复足够快（缓存主机事实），列表不为一个插件卡住。
 *
 * **同一插件同一时刻至多一次在途询问**：上一次还没回来（例如超时后插件不理中止信号、仍在跑），
 * 新的列表复用那一次，不再发起新的——否则一个不理信号的插件会让在途账本随每次 `plugin.list` 累积。
 */
import { pluginReadinessOf, type ToposPluginManifest } from '@topos/plugin-contract';

import type { ToposHost } from './host.js';
import { callPluginControl } from './plugin-call-rpc.js';

/** 一次就绪询问的上限。 */
export const PLUGIN_READINESS_TIMEOUT_MS = 3_000;

function withinLimit<T>(call: Promise<T>, limitMs: number, abort: AbortController): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      abort.abort();
      reject(new Error('readiness timeout'));
    }, limitMs);
  });
  return Promise.race([call, expired]).finally(() => clearTimeout(timer));
}

const inflight = new WeakMap<ToposHost, Map<string, Promise<unknown>>>();

/** 同一宿主、同一插件的在途询问；没有才发起，回来（成功或失败）即撤下。 */
function sharedAsk(
  host: ToposHost,
  pluginId: string,
  method: string,
  abort: AbortController,
): Promise<unknown> {
  let byPlugin = inflight.get(host);
  if (byPlugin === undefined) {
    byPlugin = new Map();
    inflight.set(host, byPlugin);
  }
  const existing = byPlugin.get(pluginId);
  if (existing !== undefined) {
    return existing;
  }
  const owner = byPlugin;
  const asked: Promise<unknown> = callPluginControl(
    host,
    { pluginId, method },
    abort.signal,
  ).finally(() => {
    if (owner.get(pluginId) === asked) {
      owner.delete(pluginId);
    }
  });
  // 所有等待者都已超时离开时，迟到的失败不该变成未处理的拒绝。
  asked.catch(() => undefined);
  owner.set(pluginId, asked);
  return asked;
}

/** 这个插件此刻还差的那件事（面向用户的一句话）；就绪、未登记或不知道时答 `undefined`。 */
export async function pluginReadinessTextOf(
  host: ToposHost,
  manifest: ToposPluginManifest,
  limitMs: number = PLUGIN_READINESS_TIMEOUT_MS,
): Promise<string | undefined> {
  const method = manifest.declares.readiness?.status;
  if (method === undefined) {
    return undefined;
  }
  const abort = new AbortController();
  try {
    const answer = await withinLimit(sharedAsk(host, manifest.id, method, abort), limitMs, abort);
    const readiness = pluginReadinessOf(answer);
    return readiness?.ready === false ? readiness.needsConfig : undefined;
  } catch {
    return undefined;
  }
}

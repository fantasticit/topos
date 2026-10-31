import type { ToposPluginManifest } from '@topos/plugin-contract';
import type { ToposPluginModule } from '@topos/plugin-node-api';

import { boundedPool } from './bounded-concurrency.js';

/**
 * 同时在途的插件入口 import 上限。取 4 的理由（裁决见 `openspec/changes/topos-parallel-plugin-import`）：
 * Node 22 的 ESM 加载器经 libuv 线程池异步读源码，线程池缺省就是 4 条线程，再多的并发入口只会在
 * 线程池前排队，同时把更多模块图的中间状态压在内存里；本机实测 4 不慢于不设上限。
 */
export const PLUGIN_IMPORT_CONCURRENCY = 4;

/** 一个插件入口 import 的落定结果。`skipped` 表示必需依赖的 import 已失败，本插件不再 import。 */
export type PluginImportResult =
  | { readonly kind: 'loaded'; readonly module: ToposPluginModule }
  | { readonly kind: 'failed'; readonly error: unknown }
  | { readonly kind: 'skipped' };

export interface PluginImportSource {
  load(): Promise<ToposPluginModule>;
}

/**
 * 等待边只来自必需依赖（`dependencies` 中 `required: true` 的那些）。`ordered` 是拓扑序，在场的必需依赖
 * 必然排在前面，所以等待只指向前面，构不成环，调度不会自锁。不在前面的必需依赖只可能是已被依赖图剔除
 * （例如依赖环成员）、永远不会激活的插件，此时返回 `undefined`：依赖方不 import。
 *
 * `capability.requires` 不构成边：依赖图的拓扑序与激活循环都不读它，串行时它既不排序也不拦截；把它当边
 * 只会让「等不等」随 id 的字典序变化。
 */
function importGatesOf(
  manifest: ToposPluginManifest,
  earlier: ReadonlySet<string>,
): readonly string[] | undefined {
  const required = manifest.capability.dependencies
    .filter((one) => one.required)
    .map((one) => one.id);
  return required.every((id) => earlier.has(id)) ? required : undefined;
}

/**
 * 按依赖分层调度插件入口 import，返回逐插件的落定结果（这些 promise 永不拒绝）。
 *
 * - 边只来自 `dependencies` 中 `required: true` 的那些：依赖方等被依赖方 import 落定后才开始；可选依赖与
 *   `requires` 不构成边（缺了它们消费方照样 import 与激活，挡住只会白白串行）。
 * - 必需依赖的 import 失败、被跳过或已被依赖图剔除时，依赖方不再 import，与串行时「依赖未激活就不加载」
 *   一致。
 * - 同一时刻在途的 import 不超过 `limit`。
 *
 * 激活不在这里：调用方仍按 `ordered` 逐个等结果、逐个 `activate()`，注册表与诊断顺序因此与串行时相同。
 */
export function schedulePluginImports(
  ordered: readonly ToposPluginManifest[],
  sources: ReadonlyMap<string, PluginImportSource>,
  limit: number = PLUGIN_IMPORT_CONCURRENCY,
): ReadonlyMap<string, Promise<PluginImportResult>> {
  const pool = boundedPool(Math.max(1, limit));
  const results = new Map<string, Promise<PluginImportResult>>();
  const earlier = new Set<string>();
  for (const manifest of ordered) {
    const source = sources.get(manifest.id);
    if (source === undefined) {
      earlier.add(manifest.id);
      continue;
    }
    const gates = importGatesOf(manifest, earlier);
    if (gates === undefined) {
      results.set(manifest.id, Promise.resolve({ kind: 'skipped' }));
      earlier.add(manifest.id);
      continue;
    }
    const upstream = gates.map((id) => results.get(id));
    results.set(
      manifest.id,
      (async (): Promise<PluginImportResult> => {
        const settled = await Promise.all(upstream);
        if (settled.some((one) => one?.kind !== 'loaded')) {
          return { kind: 'skipped' };
        }
        try {
          return { kind: 'loaded', module: await pool.run(() => source.load()) };
        } catch (error) {
          return { kind: 'failed', error };
        }
      })(),
    );
    earlier.add(manifest.id);
  }
  return results;
}

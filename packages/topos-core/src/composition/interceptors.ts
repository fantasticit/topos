/** 通用拦截阶段：准备阶段先于扩展阶段，阶段内按 order/id 确定排序。 */

import type { CacheBaseline } from '../model/index.js';
import { combineDisposers, createDisposer, type Disposer } from '../registry/index.js';

import type { AgentConfig } from './agent.js';
import type { RunContext } from './run.js';

export interface RunInterceptorContext {
  readonly run: RunContext;
  readonly config: AgentConfig;

  readonly cache: CacheBaseline | undefined;
}

export interface RunInterceptor {
  readonly phase?: 'preparation' | 'extension';

  readonly id: string;

  readonly order: number;

  attach(context: RunInterceptorContext): Disposer | undefined;
}

export type RunInterceptorOrigin =
  { readonly kind: 'core' } | { readonly kind: 'plugin'; readonly plugin: string };

export const CORE_INTERCEPTOR_ORIGIN: RunInterceptorOrigin = Object.freeze({ kind: 'core' });

export interface InterceptorOrderRange {
  readonly min: number;
  readonly max: number;
}

export const PLUGIN_INTERCEPTOR_ORDER_RANGE: InterceptorOrderRange = Object.freeze({
  min: 100,
  max: Number.POSITIVE_INFINITY,
});

function assertInterceptorOrderAllowed(entry: RunInterceptor, origin: RunInterceptorOrigin): void {
  if (origin.kind === 'core') {
    return;
  }
  const { min, max } = PLUGIN_INTERCEPTOR_ORDER_RANGE;
  if (entry.order >= min && entry.order <= max) {
    return;
  }
  throw new TypeError(
    `插件 ${origin.plugin} 贡献的拦截器 ${entry.id} 声明 order=${entry.order}，超出允许区间 [${min}, ${max}]；` +
      `插件拦截器 order 必须不小于 ${min}；准备阶段通过 phase 显式声明`,
    { cause: { id: entry.id, plugin: origin.plugin, order: entry.order, allowed: { min, max } } },
  );
}

const interceptors = new Map<string, RunInterceptor>();

export function registerRunInterceptor(
  entry: RunInterceptor,
  origin: RunInterceptorOrigin = CORE_INTERCEPTOR_ORIGIN,
): Disposer {
  assertInterceptorOrderAllowed(entry, origin);
  if (interceptors.has(entry.id)) {
    throw new TypeError(`拦截器 ${entry.id} 已经登记过了；两份同名拦截器谁在跑是答不出来的问题。`);
  }
  interceptors.set(entry.id, entry);
  return createDisposer(() => {
    if (interceptors.get(entry.id) === entry) {
      interceptors.delete(entry.id);
    }
  });
}

export function runInterceptors(): readonly RunInterceptor[] {
  return [...interceptors.values()].sort(compareInterceptors);
}

function seatedInterceptors(extra: readonly RunInterceptor[]): readonly RunInterceptor[] {
  const seen = new Set<string>();
  const all = [...runInterceptors(), ...extra];
  for (const entry of all) {
    if (seen.has(entry.id)) {
      throw new TypeError(
        `拦截器 ${entry.id} 在这次运行上出现了两次；两份同名拦截器谁在跑是答不出来的问题。`,
      );
    }
    seen.add(entry.id);
  }
  return all.sort(compareInterceptors);
}

export function attachRunInterceptors(
  context: RunInterceptorContext,
  extra: readonly RunInterceptor[] = [],
): Disposer {
  const attached = seatedInterceptors(extra)
    .map((entry) => entry.attach(context))
    .filter((disposer): disposer is Disposer => disposer !== undefined);
  return combineDisposers(...attached);
}

function compareInterceptors(left: RunInterceptor, right: RunInterceptor): number {
  const phaseOrder = (entry: RunInterceptor): number => (entry.phase === 'preparation' ? 0 : 1);
  return (
    phaseOrder(left) - phaseOrder(right) ||
    left.order - right.order ||
    left.id.localeCompare(right.id)
  );
}

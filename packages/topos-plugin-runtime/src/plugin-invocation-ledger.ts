import type { PluginIdentity } from '@topos/plugin-node-api';

import type {
  OwnedPluginContribution,
  PluginContributionRegistry,
} from './contribution-registry.js';

export type PluginInvocationErrorCode =
  'PLUGIN_CONTROL_UNAVAILABLE' | 'PLUGIN_CONTROL_OUTCOME_UNKNOWN';

/** 账本拒绝或无法确认一次调用的结果；只携带通用错误码，不认识任何方法名。 */
export class PluginInvocationError extends Error {
  readonly code: PluginInvocationErrorCode;
  readonly pluginId: string;

  constructor(code: PluginInvocationErrorCode, pluginId: string, options?: { cause?: unknown }) {
    super(
      code === 'PLUGIN_CONTROL_UNAVAILABLE'
        ? `插件 ${pluginId} 正在停用或已换代，调用未执行。`
        : `插件 ${pluginId} 在调用期间被停用，操作结果未知。`,
      options,
    );
    this.name = 'PluginInvocationError';
    this.code = code;
    this.pluginId = pluginId;
  }
}

/** 交给在途调用 signal 的中止原因：所属 generation 开始排空。 */
export class PluginGenerationDrainingError extends Error {
  readonly code = 'PLUGIN_GENERATION_DRAINING' as const;

  constructor(readonly plugin: PluginIdentity) {
    super(`插件 ${plugin.id} 的 generation 正在排空。`);
    this.name = 'PluginGenerationDrainingError';
  }
}

export interface PluginInvocationTicket {
  readonly signal: AbortSignal;
  /** 幂等；调用结束（无论成败）都必须调用一次。 */
  end(): void;
}

export interface PluginInvocationLedger {
  /** generation 非 active 时同步抛 PLUGIN_CONTROL_UNAVAILABLE；否则登记并给出 signal。 */
  begin(record: OwnedPluginContribution): PluginInvocationTicket;
  /** begin → call(signal) → end；排空中止后才兑现的结果一律改报 OUTCOME_UNKNOWN。 */
  invoke<T>(
    record: OwnedPluginContribution,
    call: (signal: AbortSignal) => T | Promise<T>,
  ): Promise<T>;
  /** 注销 onDrain；已登记的调用不再被排空中止。 */
  dispose(): void;
}

interface InFlight {
  readonly controller: AbortController;
  readonly settled: Promise<void>;
  readonly settle: () => void;
}

function generationKeyOf(plugin: PluginIdentity): string {
  return `${plugin.id}@${plugin.version}#${String(plugin.generation)}`;
}

function inFlight(): InFlight {
  let settle!: () => void;
  const settled = new Promise<void>((resolve) => {
    settle = resolve;
  });
  return { controller: new AbortController(), settled, settle };
}

/**
 * 每代插件的在途调用账本。排空时先中止本代全部调用、再等它们结束；
 * 不设自己的定时器——超时沿用注册表 drain 的 deadline，泄漏即 `disabled-with-leaks`。
 */
export function createPluginInvocationLedger(
  registry: PluginContributionRegistry,
): PluginInvocationLedger {
  const generations = new Map<string, Set<InFlight>>();
  const unsubscribe = registry.onDrain(async (plugin) => {
    const entries = [...(generations.get(generationKeyOf(plugin)) ?? [])];
    for (const entry of entries) {
      entry.controller.abort(new PluginGenerationDrainingError(plugin));
    }
    await Promise.allSettled(entries.map((entry) => entry.settled));
  });

  const begin = (record: OwnedPluginContribution): PluginInvocationTicket => {
    if (registry.generationState(record.plugin) !== 'active') {
      throw new PluginInvocationError('PLUGIN_CONTROL_UNAVAILABLE', record.plugin.id);
    }
    const key = generationKeyOf(record.plugin);
    const entries = generations.get(key) ?? new Set<InFlight>();
    generations.set(key, entries);
    const entry = inFlight();
    entries.add(entry);
    let ended = false;
    return Object.freeze({
      signal: entry.controller.signal,
      end() {
        if (ended) {
          return;
        }
        ended = true;
        entries.delete(entry);
        if (entries.size === 0 && generations.get(key) === entries) {
          generations.delete(key);
        }
        entry.settle();
      },
    });
  };

  return Object.freeze({
    begin,
    async invoke<T>(
      record: OwnedPluginContribution,
      call: (signal: AbortSignal) => T | Promise<T>,
    ): Promise<T> {
      const ticket = begin(record);
      try {
        const value = await call(ticket.signal);
        if (ticket.signal.aborted) {
          throw new PluginInvocationError('PLUGIN_CONTROL_OUTCOME_UNKNOWN', record.plugin.id);
        }
        return value;
      } catch (error) {
        if (
          ticket.signal.aborted &&
          !(
            error instanceof PluginInvocationError &&
            error.code === 'PLUGIN_CONTROL_OUTCOME_UNKNOWN'
          )
        ) {
          throw new PluginInvocationError('PLUGIN_CONTROL_OUTCOME_UNKNOWN', record.plugin.id, {
            cause: error,
          });
        }
        throw error;
      } finally {
        ticket.end();
      }
    },
    dispose() {
      unsubscribe();
    },
  });
}

const ledgers = new WeakMap<PluginContributionRegistry, PluginInvocationLedger>();

/** 同一注册表（或同一不可变视图）只挂一份账本，供宿主各调用入口与插件间调用共用。 */
export function pluginInvocationLedgerOf(
  registry: PluginContributionRegistry,
): PluginInvocationLedger {
  let ledger = ledgers.get(registry);
  if (ledger === undefined) {
    ledger = createPluginInvocationLedger(registry);
    ledgers.set(registry, ledger);
  }
  return ledger;
}

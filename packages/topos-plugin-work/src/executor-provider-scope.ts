import type { AgentConfig, RunContext } from '@topos/core';
import type { PluginExtensionSlotAccess, PluginSlotLease } from '@topos/plugin-node-api';

import {
  aggregateWorkExecutorCoordination,
  type WorkExecutorCoordination,
} from './executor-coordination.js';
import { markDefinitelyNotStartedLeaseFailure } from './executor-start-state.js';
import {
  createWorkExecutorRegistry,
  WORK_EXECUTOR_SLOT,
  type WorkDispatchDecision,
  type WorkDispatchOutcome,
  type WorkExecutor,
  type WorkExecutorAccess,
  type WorkExecutorRegistry,
  type WorkExecutorRegistryOptions,
} from './executors.js';
import type { WorkItem } from './types.js';

export interface WorkExecutorProviderContext {
  readonly run: RunContext;
  readonly config: Partial<AgentConfig>;
}

export interface WorkExecutorProviderHandle {
  readonly executors: Readonly<Record<string, WorkExecutor | undefined>>;
  /** 本轮工具操作面；不给即这个 provider 只贡献执行体。 */
  readonly coordination?: WorkExecutorCoordination | undefined;
  /** Agent 完成装配后回填最终配置与实际工具表；只用于确实依赖装配结果的执行体。 */
  ready?(
    agent: { readonly tools: readonly import('@topos/core').Tool[] },
    config: AgentConfig,
  ): void | Promise<void>;
  /** 撤销这一轮创建的全部执行体。关闭后旧引用已经 fail-closed。 */
  dispose(): void | Promise<void>;
}

/** 消费插件按运行创建带所有权的执行体句柄；静态槽值不得捕获上一轮的 RunContext。 */
export interface WorkExecutorProvider {
  create(context: WorkExecutorProviderContext): WorkExecutorProviderHandle;
}

function executorProviderOf(value: unknown, pluginId: string): WorkExecutorProvider {
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof (value as { readonly create?: unknown }).create !== 'function'
  ) {
    throw new TypeError(`插件 ${pluginId} 向工作项执行槽注册了无效提供方。`);
  }
  return value as WorkExecutorProvider;
}

function providerHandleOf(value: unknown, pluginId: string): WorkExecutorProviderHandle {
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof (value as { readonly executors?: unknown }).executors !== 'object' ||
    (value as { readonly executors?: unknown }).executors === null ||
    Array.isArray((value as { readonly executors?: unknown }).executors) ||
    ('ready' in value &&
      (value as { readonly ready?: unknown }).ready !== undefined &&
      typeof (value as { readonly ready?: unknown }).ready !== 'function') ||
    typeof (value as { readonly dispose?: unknown }).dispose !== 'function'
  ) {
    throw new TypeError(`插件 ${pluginId} 创建了无效的工作项执行体句柄。`);
  }
  return value as WorkExecutorProviderHandle;
}

function executorOf(value: unknown, pluginId: string, key: string): WorkExecutor {
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof (value as { readonly start?: unknown }).start !== 'function' ||
    ('isRunning' in value &&
      (value as { readonly isRunning?: unknown }).isRunning !== undefined &&
      typeof (value as { readonly isRunning?: unknown }).isRunning !== 'function') ||
    ('cancel' in value &&
      (value as { readonly cancel?: unknown }).cancel !== undefined &&
      typeof (value as { readonly cancel?: unknown }).cancel !== 'function')
  ) {
    throw new TypeError(`插件 ${pluginId} 为派发键 ${key} 创建了无效执行体。`);
  }
  return value as WorkExecutor;
}

export interface WorkExecutorSlotOptions
  extends WorkExecutorRegistryOptions, WorkExecutorProviderContext {
  readonly onDisposeFailed?: ((pluginId: string, error: unknown) => void) | undefined;
}

export class WorkExecutorScopeExpiredError extends Error {
  readonly code = 'WORK_EXECUTOR_SCOPE_EXPIRED';

  constructor(readonly epoch: number) {
    super(`工作项执行体作用域已关闭（epoch ${epoch}）。`);
    this.name = 'WorkExecutorScopeExpiredError';
  }
}

export class WorkExecutorProviderLeaseExpiredError extends Error {
  readonly code = 'WORK_EXECUTOR_PROVIDER_LEASE_EXPIRED';

  constructor(
    readonly pluginId: string,
    readonly phase: 'before-start' | 'after-start' | 'operation' = 'operation',
    options?: ErrorOptions,
  ) {
    super(`插件 ${pluginId} 的工作项执行体租约已经失效。`, options);
    this.name = 'WorkExecutorProviderLeaseExpiredError';
  }
}

export interface WorkExecutorScope {
  readonly registry: WorkExecutorAccess;
  readonly coordination?: WorkExecutorCoordination | undefined;
  readonly epoch: number;
  readonly closed: boolean;
  ready(
    agent: { readonly tools: readonly import('@topos/core').Tool[] },
    config: AgentConfig,
  ): Promise<void>;
  close(): Promise<void>;
}

interface OwnedProviderHandle {
  readonly pluginId: string;
  readonly provider: WorkExecutorProvider;
  readonly handle: WorkExecutorProviderHandle;
  readonly lease: PluginSlotLease;
}

function assertProviderLease(
  owned: OwnedProviderHandle,
  phase: WorkExecutorProviderLeaseExpiredError['phase'] = 'operation',
): void {
  try {
    if (owned.lease.value() !== owned.provider) {
      throw new WorkExecutorProviderLeaseExpiredError(owned.pluginId, phase);
    }
  } catch (error) {
    if (error instanceof WorkExecutorProviderLeaseExpiredError) {
      throw error;
    }
    throw new WorkExecutorProviderLeaseExpiredError(owned.pluginId, phase, { cause: error });
  }
}

function assertProviderLeaseBeforeStart(owned: OwnedProviderHandle): void {
  try {
    assertProviderLease(owned, 'before-start');
  } catch (error) {
    markDefinitelyNotStartedLeaseFailure(error);
    throw error;
  }
}

function guardedExecutor(owned: OwnedProviderHandle, executor: WorkExecutor): WorkExecutor {
  return Object.freeze({
    async start(item: WorkItem): Promise<void> {
      assertProviderLeaseBeforeStart(owned);
      await executor.start(item);
      assertProviderLease(owned, 'after-start');
    },
    ...(executor.isRunning === undefined
      ? {}
      : {
          isRunning(item: WorkItem): boolean {
            assertProviderLease(owned);
            const running = executor.isRunning?.(item) ?? true;
            assertProviderLease(owned);
            return running;
          },
        }),
    ...(executor.cancel === undefined
      ? {}
      : {
          async cancel(item: WorkItem, reason: string): Promise<void> {
            assertProviderLease(owned);
            await executor.cancel?.(item, reason);
            assertProviderLease(owned);
          },
        }),
  });
}

async function acquireProviderHandle(
  consumer: PluginSlotLease,
  context: WorkExecutorProviderContext,
): Promise<OwnedProviderHandle> {
  let candidate: unknown;
  try {
    const provider = executorProviderOf(consumer.value(), consumer.owner.id);
    candidate = provider.create(context);
    const handle = providerHandleOf(candidate, consumer.owner.id);
    return { pluginId: consumer.owner.id, provider, handle, lease: consumer };
  } catch (error) {
    const cleanupErrors: unknown[] = [];
    if (typeof candidate === 'object' && candidate !== null) {
      try {
        const dispose = Reflect.get(candidate, 'dispose') as unknown;
        if (typeof dispose === 'function') {
          await Reflect.apply(dispose, candidate, []);
        }
      } catch (cleanupError) {
        cleanupErrors.push(cleanupError);
      }
    }
    try {
      consumer.release();
    } catch (cleanupError) {
      cleanupErrors.push(cleanupError);
    }
    if (cleanupErrors.length > 0) {
      throw new AggregateError(
        [error, ...cleanupErrors],
        `插件 ${consumer.owner.id} 的工作项执行体创建失败，且清理未能完整完成。`,
        { cause: error },
      );
    }
    throw error;
  }
}

async function disposeProviderHandles(
  handles: readonly OwnedProviderHandle[],
  onFailed: WorkExecutorSlotOptions['onDisposeFailed'],
): Promise<void> {
  const errors: unknown[] = [];
  for (const owned of [...handles].reverse()) {
    try {
      await owned.handle.dispose();
    } catch (error) {
      errors.push(error);
      try {
        onFailed?.(owned.pluginId, error);
      } catch {
        // 诊断出口不得中断其余 handle/release，也不得覆盖真正的 disposer 错误。
      }
    } finally {
      try {
        owned.lease.release();
      } catch (releaseError) {
        errors.push(releaseError);
      }
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, `工作项执行体释放失败：${String(errors.length)} 项。`);
  }
}

function createGuardedExecutorAccess(
  base: WorkExecutorRegistry,
  handles: readonly OwnedProviderHandle[],
  assertActive: () => void,
): WorkExecutorAccess {
  const assertProvidersActive = (): void => {
    assertActive();
    for (const owned of handles) {
      assertProviderLease(owned);
    }
  };
  return Object.freeze({
    registered(): readonly string[] {
      assertProvidersActive();
      return base.registered();
    },
    decide(item: WorkItem): WorkDispatchDecision {
      assertProvidersActive();
      return base.decide(item);
    },
    async dispatch(item: WorkItem): Promise<WorkDispatchOutcome> {
      assertActive();
      return await base.dispatch(item);
    },
    async cancel(item: WorkItem, reason: string): Promise<void> {
      assertActive();
      await base.cancel(item, reason);
    },
  });
}

function contributesToWorkRuntime(owned: OwnedProviderHandle): boolean {
  return (
    owned.handle.ready !== undefined ||
    owned.handle.coordination !== undefined ||
    Object.values(owned.handle.executors).some((executor) => executor !== undefined)
  );
}

function workExecutorScope(
  registry: WorkExecutorAccess,
  coordination: WorkExecutorCoordination | undefined,
  activeHandles: readonly OwnedProviderHandle[],
  cleanupHandles: readonly OwnedProviderHandle[],
  options: WorkExecutorSlotOptions,
  state: {
    readonly assertActive: () => void;
    readonly close: () => void;
    readonly epoch: () => number;
    readonly closed: () => boolean;
  },
): WorkExecutorScope {
  let closing: Promise<void> | undefined;
  let readyQueue = Promise.resolve();
  return Object.freeze({
    registry,
    ...(coordination === undefined ? {} : { coordination }),
    get epoch(): number {
      return state.epoch();
    },
    get closed(): boolean {
      return state.closed();
    },
    async ready(
      agent: { readonly tools: readonly import('@topos/core').Tool[] },
      config: AgentConfig,
    ): Promise<void> {
      state.assertActive();
      const operation = readyQueue.then(async () => {
        for (const owned of activeHandles) {
          assertProviderLease(owned);
          await owned.handle.ready?.(agent, config);
          assertProviderLease(owned);
        }
      });
      readyQueue = operation.then(
        () => undefined,
        () => undefined,
      );
      await operation;
    },
    close(): Promise<void> {
      closing ??= (async () => {
        state.close();
        await readyQueue;
        await disposeProviderHandles(cleanupHandles, options.onDisposeFailed);
      })();
      return closing;
    },
  });
}

/** 从 owner slot 构造本轮执行体作用域；重复键、关闭后调用都 fail-closed。 */
export async function createWorkExecutorScopeFromSlots(
  slots: PluginExtensionSlotAccess,
  options: WorkExecutorSlotOptions,
): Promise<WorkExecutorScope> {
  const base = createWorkExecutorRegistry(options);
  const handles: OwnedProviderHandle[] = [];
  let epoch = 0;
  let closed = false;
  const assertActive = (): void => {
    if (closed) {
      throw new WorkExecutorScopeExpiredError(epoch);
    }
  };
  try {
    for (const consumer of slots.consumers(WORK_EXECUTOR_SLOT)) {
      const owned = await acquireProviderHandle(consumer, {
        run: options.run,
        config: options.config,
      });
      handles.push(owned);
      assertProviderLease(owned);
    }
    const activeHandles = handles.filter(contributesToWorkRuntime);
    const coordination = aggregateWorkExecutorCoordination(
      activeHandles.flatMap((owned) =>
        owned.handle.coordination === undefined
          ? []
          : [
              {
                pluginId: owned.pluginId,
                coordination: owned.handle.coordination,
                assertActive: () => {
                  assertActive();
                  assertProviderLease(owned);
                },
              },
            ],
      ),
    );
    for (const owned of activeHandles) {
      for (const [key, executor] of Object.entries(owned.handle.executors)) {
        if (executor !== undefined) {
          base.register(key, guardedExecutor(owned, executorOf(executor, owned.pluginId, key)));
        }
      }
    }
    const registry = createGuardedExecutorAccess(base, activeHandles, assertActive);
    return workExecutorScope(registry, coordination, activeHandles, handles, options, {
      assertActive,
      close() {
        closed = true;
        epoch += 1;
      },
      epoch: () => epoch,
      closed: () => closed,
    });
  } catch (error) {
    closed = true;
    epoch += 1;
    try {
      await disposeProviderHandles(handles, options.onDisposeFailed);
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        '工作项执行体作用域创建失败，且回滚期间发生错误。',
        { cause: error },
      );
    }
    throw error;
  }
}

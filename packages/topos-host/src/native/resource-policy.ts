import os from 'node:os';
import type { ToposHost } from '../host.js';
import {
  readLocalDocument,
  updateLocalDocument,
  objectOf,
  onlyKeys,
  revisionOf,
  requireRevision,
} from '../local-document.js';
import { assertRestartAllowed } from '../restart-readiness.js';
import { nativeError } from './window-registry.js';

export interface ExecutionResourcePolicy {
  revision: number;
  maxConcurrentCommands: number | null;
  priority: 'normal' | 'low' | 'lowest';
  capToolchainThreads: boolean;
}
const file = 'desktop-execution-resources.json';
const watchers = new WeakMap<ToposHost, Set<() => void>>();
export function watchExecutionResources(host: ToposHost, changed: () => void) {
  const listeners = watchers.get(host) ?? new Set<() => void>();
  listeners.add(changed);
  watchers.set(host, listeners);
}
const initial = (): ExecutionResourcePolicy => ({
  revision: 0,
  maxConcurrentCommands: null,
  priority: 'normal',
  capToolchainThreads: false,
});
function decode(raw: unknown): ExecutionResourcePolicy {
  const value = objectOf(raw);
  onlyKeys(value, ['revision', 'maxConcurrentCommands', 'priority', 'capToolchainThreads']);
  const limit = value.maxConcurrentCommands;
  if (limit !== null && (!Number.isInteger(limit) || Number(limit) < 1 || Number(limit) > 64)) {
    return nativeError('INVALID_PARAMS', '命令并发必须为一至六十四的整数或明确不限。请检查输入。');
  }
  if (
    !['normal', 'low', 'lowest'].includes(String(value.priority)) ||
    typeof value.capToolchainThreads !== 'boolean'
  ) {
    return nativeError('INVALID_PARAMS', '执行资源策略无效。请重新读取后保存。');
  }
  return {
    revision: revisionOf(value.revision),
    maxConcurrentCommands: limit as number | null,
    priority: value.priority as ExecutionResourcePolicy['priority'],
    capToolchainThreads: value.capToolchainThreads,
  };
}
export function readExecutionResources(host: ToposHost) {
  return readLocalDocument(host, file, decode, initial);
}
export async function saveExecutionResources(host: ToposHost, revision: number, patch: unknown) {
  assertRestartAllowed(host);
  const input = objectOf(patch);
  onlyKeys(input, ['maxConcurrentCommands', 'priority', 'capToolchainThreads']);
  if (process.platform === 'win32' && input.priority !== undefined && input.priority !== 'normal') {
    return nativeError(
      'RESOURCE_PRIORITY_UNAVAILABLE',
      '当前系统暂不支持此优先级。请使用普通优先级。',
    );
  }
  const saved = await updateLocalDocument(host, file, decode, initial, (current) => {
    assertRestartAllowed(host);
    requireRevision(current.revision, revision);
    return decode({ ...current, ...input, revision: current.revision + 1 });
  });
  for (const listener of watchers.get(host) ?? []) {
    listener();
  }
  return saved;
}
export function resourcePreset(name: string, cores = os.availableParallelism()) {
  const values = {
    full: { maxConcurrentCommands: null, priority: 'normal', capToolchainThreads: false },
    balanced: {
      maxConcurrentCommands: Math.min(64, Math.max(2, Math.ceil(cores / 2))),
      priority: 'low',
      capToolchainThreads: true,
    },
    background: { maxConcurrentCommands: 2, priority: 'lowest', capToolchainThreads: true },
  };
  if (!Object.hasOwn(values, name)) {
    return nativeError('INVALID_PARAMS', '资源预设不可用。请重新选择。');
  }
  return values[name as keyof typeof values];
}
export function resourceEnvironment(
  policy: ExecutionResourcePolicy,
  env: Readonly<Record<string, string>>,
  cores = os.availableParallelism(),
) {
  if (!policy.capToolchainThreads) {
    return env;
  }
  const count = String(Math.max(1, Math.ceil(cores / (policy.priority === 'lowest' ? 4 : 2))));
  const desired = {
    VITEST_MAX_FORKS: count,
    VITEST_MAX_THREADS: count,
    CARGO_BUILD_JOBS: count,
    ...(process.platform === 'win32' ? {} : { MAKEFLAGS: `-j${count}` }),
  };
  return { ...desired, ...env };
}

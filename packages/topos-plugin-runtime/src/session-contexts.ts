/**
 * **会话上下文贡献的平台收集**：一句点名了执行方的输入交出去之前，并发问每个已启用、正在运行的
 * `session-context` 贡献者，按注册顺序收齐片段。
 *
 * 任一贡献者抛错、超时、超出大小上限或交回的形状不对，只丢它那一份并经 `onDropped` 报一条
 * 只含插件身份与原因的诊断（不带正文——那可能是用户数据）；这一句照常交出，不因上下文失败被拦。
 */
import type { WorkspaceContext } from '@topos/core';
import {
  PLUGIN_SESSION_CONTEXT_MAX_BYTES,
  PLUGIN_SESSION_CONTEXT_TIMEOUT_MS,
  type AuxiliaryModelBindingAccess,
  type PluginIdentity,
  type PluginSessionContextContribution,
  type PluginSessionContextFragment,
} from '@topos/plugin-node-api';

import type {
  OwnedPluginContribution,
  PluginContributionRegistry,
} from './contribution-registry.js';
import { invokeGuardedPluginContribution } from './generation-invocation-guards.js';
import { ownerAuxiliaryModelAccess } from './owner-auxiliary-model-access.js';

/** 来源标签的长度上限（字符）；超过按形状不对丢弃。 */
const LABEL_MAX_LENGTH = 200;

export type PluginSessionContextDropReason = 'error' | 'timeout' | 'oversize' | 'invalid';

export interface PluginSessionContextDroppedNotice {
  readonly pluginId: PluginIdentity['id'];
  readonly version: PluginIdentity['version'];
  readonly generation: PluginIdentity['generation'];
  readonly reason: PluginSessionContextDropReason;
}

export interface SessionContextCollectRequest {
  readonly workspace: WorkspaceContext;
  readonly sessionId: string;
  readonly text: string;
  readonly signal?: AbortSignal | undefined;
}

export interface SessionContextCollectOptions {
  readonly enabledPluginIds?: ReadonlySet<string> | undefined;
  readonly auxiliaryModels?: AuxiliaryModelBindingAccess | undefined;
  readonly onDropped?: ((notice: PluginSessionContextDroppedNotice) => void) | undefined;
  readonly timeoutMs?: number | undefined;
  readonly maxBytes?: number | undefined;
}

/** 诊断里写的那一行：只有插件身份与原因。 */
export function sessionContextDroppedLogLine(notice: PluginSessionContextDroppedNotice): string {
  return `[topos-plugin] 插件 ${notice.pluginId}@${notice.version}（第 ${String(notice.generation)} 代）的会话上下文未带上：${notice.reason}`;
}

function contributionOf(value: unknown): PluginSessionContextContribution | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const contribution = value as Partial<PluginSessionContextContribution>;
  return typeof contribution.contribute === 'function'
    ? (contribution as PluginSessionContextContribution)
    : undefined;
}

class Dropped extends Error {
  constructor(readonly reason: PluginSessionContextDropReason) {
    super(reason);
  }
}

function fragmentOf(value: unknown, maxBytes: number): PluginSessionContextFragment | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Dropped('invalid');
  }
  const { label, text } = value as Readonly<Record<string, unknown>>;
  if (
    typeof label !== 'string' ||
    label.trim() === '' ||
    label.length > LABEL_MAX_LENGTH ||
    typeof text !== 'string'
  ) {
    throw new Dropped('invalid');
  }
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new Dropped('oversize');
  }
  return text.trim() === '' ? undefined : Object.freeze({ label, text });
}

async function withTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  outer: AbortSignal | undefined,
): Promise<T> {
  const controller = new AbortController();
  const signal =
    outer === undefined ? controller.signal : AbortSignal.any([outer, controller.signal]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort(new Dropped('timeout'));
      reject(new Dropped('timeout'));
    }, timeoutMs);
  });
  try {
    return await Promise.race([run(signal), expired]);
  } finally {
    clearTimeout(timer);
  }
}

async function one(
  registry: PluginContributionRegistry,
  record: OwnedPluginContribution,
  contribution: PluginSessionContextContribution,
  request: SessionContextCollectRequest,
  options: SessionContextCollectOptions,
): Promise<PluginSessionContextFragment | undefined> {
  try {
    const value = await withTimeout(
      (signal) =>
        invokeGuardedPluginContribution(registry, record, () =>
          contribution.contribute(
            Object.freeze({
              workspace: request.workspace,
              sessionId: request.sessionId,
              text: request.text,
              signal,
              auxiliaryModels: ownerAuxiliaryModelAccess(registry, record, options.auxiliaryModels),
            }),
          ),
        ),
      options.timeoutMs ?? PLUGIN_SESSION_CONTEXT_TIMEOUT_MS,
      request.signal,
    );
    return fragmentOf(value, options.maxBytes ?? PLUGIN_SESSION_CONTEXT_MAX_BYTES);
  } catch (error) {
    options.onDropped?.(
      Object.freeze({
        pluginId: record.plugin.id,
        version: record.plugin.version,
        generation: record.plugin.generation,
        reason: error instanceof Dropped ? error.reason : 'error',
      }),
    );
    return undefined;
  }
}

/** 收齐已启用贡献者的上下文；按注册顺序返回，没有即空数组。 */
export async function collectPluginSessionContext(
  registry: PluginContributionRegistry | undefined,
  request: SessionContextCollectRequest,
  options: SessionContextCollectOptions = {},
): Promise<readonly PluginSessionContextFragment[]> {
  if (registry === undefined) {
    return Object.freeze([]);
  }
  const pending = registry.list('session-context').flatMap((record) => {
    const enabled = options.enabledPluginIds;
    if (enabled !== undefined && !enabled.has(record.plugin.id)) {
      return [];
    }
    if (registry.generationState(record.plugin) !== 'active') {
      return [];
    }
    const contribution = contributionOf(record.value);
    return contribution === undefined
      ? []
      : [one(registry, record, contribution, request, options)];
  });
  const fragments = await Promise.all(pending);
  return Object.freeze(
    fragments.filter(
      (fragment): fragment is PluginSessionContextFragment => fragment !== undefined,
    ),
  );
}

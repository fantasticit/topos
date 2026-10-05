import type { SessionEvent } from '@topos/core';
import type { EventReplayEntryProjector, ReplayEntryContent } from '@topos/core/observability';

import { capturePluginContributionGenerationSnapshot } from './contribution-generation-snapshot.js';
import type { PluginContributionRegistry } from './contribution-registry.js';

export class PluginEventReplayOwnerConflictError extends Error {
  readonly code = 'PLUGIN_EVENT_REPLAY_OWNER_CONFLICT' as const;
  readonly eventType: string;

  constructor(eventType: string) {
    super(`事件回放类型 ${eventType} 同时存在多个活动 owner，无法安全选择。`);
    this.name = 'PluginEventReplayOwnerConflictError';
    this.eventType = eventType;
  }
}

function replayEntryProjectorOf(value: unknown): EventReplayEntryProjector | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const replayEntry = (value as Readonly<Record<string, unknown>>).replayEntry;
  return typeof replayEntry === 'function' ? (replayEntry as EventReplayEntryProjector) : undefined;
}

function eventTypeOf(event: SessionEvent): string {
  return event.type === 'extension' ? event.extType : event.type;
}

function declarationIdOf(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const id = (value as Readonly<Record<string, unknown>>).id;
  return typeof id === 'string' ? id : undefined;
}

/**
 * 从一个 Host 自己的活动贡献表捕获不可变回放 owner 快照。
 *
 * generation 与记录闭集由通用 contribution snapshot 冻结；这里仅按已声明 event id
 * 建立纯 projector 表。resolver 不再读取进程全局状态，因此同一 fold 不会半旧半新，
 * 同进程中没有该 registry 的另一个 Host 也不会借到 owner。重复 owner 的冲突按实际查询
 * 的事件类型惰性报错：未被查询的自报 key 不得阻断 Core 自己的冻结兼容解释。
 */
export function capturePluginEventReplayEntrySnapshot(
  registry: PluginContributionRegistry | undefined,
): EventReplayEntryProjector {
  const generation = capturePluginContributionGenerationSnapshot(registry);
  const projectors = new Map<string, EventReplayEntryProjector>();
  const conflicts = new Set<string>();
  for (const record of generation.registry?.list('event') ?? []) {
    const declared = generation.registry
      ?.manifestOf(record.plugin)
      ?.declares.events.some((event) => declarationIdOf(event) === record.id);
    const projector = declared ? replayEntryProjectorOf(record.value) : undefined;
    if (projector === undefined) {
      continue;
    }
    if (projectors.has(record.id)) {
      conflicts.add(record.id);
      continue;
    }
    projectors.set(record.id, projector);
  }
  return (event: SessionEvent): ReplayEntryContent | undefined => {
    const eventType = eventTypeOf(event);
    if (conflicts.has(eventType)) {
      throw new PluginEventReplayOwnerConflictError(eventType);
    }
    return projectors.get(eventType)?.(event);
  };
}

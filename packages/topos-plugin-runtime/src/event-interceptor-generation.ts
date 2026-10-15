import { fabricatedStrings, type Projection, type RunInterceptor } from '@topos/core/extension';

import type {
  OwnedPluginContribution,
  PluginContributionRegistry,
} from './contribution-registry.js';
import {
  assertPluginContributionGenerationActive,
  type PluginContributionGenerationSnapshot,
} from './contribution-generation-snapshot.js';
import { guardedRunInterceptor } from './generation-invocation-guards.js';

type PluginEventProjector = (event: unknown) => Projection | undefined;

interface OwnedInterceptor {
  readonly interceptor: RunInterceptor;
  readonly owner: string;
  readonly records: readonly OwnedPluginContribution[];
}

export type PluginEventInterceptorGenerationErrorCode =
  | 'PLUGIN_EVENT_CONTRIBUTION_INVALID'
  | 'PLUGIN_EVENT_OWNER_CONFLICT'
  | 'PLUGIN_INTERCEPTOR_CONTRIBUTION_INVALID'
  | 'PLUGIN_INTERCEPTOR_OWNER_CONFLICT';

export class PluginEventInterceptorGenerationError extends Error {
  constructor(
    readonly code: PluginEventInterceptorGenerationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PluginEventInterceptorGenerationError';
  }
}

export interface MaterializedPluginEventContribution {
  readonly pluginId: string;
  readonly id: string;
  readonly declaration: unknown;
  readonly project?: PluginEventProjector | undefined;
}

export interface MaterializedPluginEventInterceptorGeneration {
  readonly events: readonly MaterializedPluginEventContribution[];
  readonly interceptors: readonly RunInterceptor[];
}

function objectOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function declarationIdOf(value: unknown): string | undefined {
  const id = objectOf(value)?.id;
  return typeof id === 'string' && id.length > 0 ? id : undefined;
}

function eventDeclarationOf(
  registry: PluginContributionRegistry,
  record: OwnedPluginContribution,
): unknown {
  const declaration =
    record.declaration ??
    registry
      .manifestOf(record.plugin)
      ?.declares.events.find((candidate) => declarationIdOf(candidate) === record.id);
  if (declarationIdOf(declaration) !== record.id) {
    throw new PluginEventInterceptorGenerationError(
      'PLUGIN_EVENT_CONTRIBUTION_INVALID',
      `插件 ${record.plugin.id} 的事件 ${record.id} 缺少对应 manifest 声明。`,
    );
  }
  return declaration;
}

function interceptorDeclarationOf(
  registry: PluginContributionRegistry,
  record: OwnedPluginContribution,
  interceptor: RunInterceptor,
): unknown {
  const declaration =
    record.declaration ??
    registry
      .manifestOf(record.plugin)
      ?.declares.interceptors.find((candidate) => declarationIdOf(candidate) === record.id);
  const descriptor = objectOf(declaration);
  if (
    declarationIdOf(declaration) !== record.id ||
    record.id !== interceptor.id ||
    (typeof descriptor?.order === 'number' && descriptor.order !== interceptor.order)
  ) {
    throw new PluginEventInterceptorGenerationError(
      'PLUGIN_INTERCEPTOR_CONTRIBUTION_INVALID',
      `插件 ${record.plugin.id} 的拦截器 ${record.id} 与 manifest 声明不一致。`,
    );
  }
  return declaration;
}

function eventProjectorOf(value: unknown): ((event: unknown) => Projection) | undefined {
  const project = typeof value === 'function' ? value : objectOf(value)?.project;
  return typeof project === 'function' ? (project as (event: unknown) => Projection) : undefined;
}

function guardedEventProjector(
  registry: PluginContributionRegistry,
  record: OwnedPluginContribution,
  projector: (event: unknown) => Projection,
): PluginEventProjector {
  return (event) => {
    assertPluginContributionGenerationActive(registry, record.plugin, record);
    try {
      const projection = projector(event);
      assertPluginContributionGenerationActive(registry, record.plugin, record);
      return fabricatedStrings(event, projection).length === 0 ? projection : undefined;
    } catch (error) {
      assertPluginContributionGenerationActive(registry, record.plugin, record);
      throw error;
    }
  };
}

function eventContributionsOf(
  registry: PluginContributionRegistry,
  records: readonly OwnedPluginContribution[],
): readonly MaterializedPluginEventContribution[] {
  const owners = new Map<string, string>();
  return Object.freeze(
    records
      .filter((record) => record.kind === 'event')
      .map((record) => {
        const owner = owners.get(record.id);
        if (owner !== undefined && owner !== record.plugin.id) {
          throw new PluginEventInterceptorGenerationError(
            'PLUGIN_EVENT_OWNER_CONFLICT',
            `事件贡献冲突 ${record.id}：${owner} 与 ${record.plugin.id}。`,
          );
        }
        owners.set(record.id, record.plugin.id);
        const declaration = eventDeclarationOf(registry, record);
        const projector = eventProjectorOf(record.value);
        const descriptor = objectOf(record.value);
        if (
          projector === undefined &&
          typeof descriptor?.replayEntry !== 'function' &&
          typeof descriptor?.replayPayload !== 'function'
        ) {
          throw new PluginEventInterceptorGenerationError(
            'PLUGIN_EVENT_CONTRIBUTION_INVALID',
            `插件 ${record.plugin.id} 的事件 ${record.id} 没有有效投影函数。`,
          );
        }
        return Object.freeze({
          pluginId: record.plugin.id,
          id: record.id,
          declaration,
          ...(projector === undefined
            ? {}
            : { project: guardedEventProjector(registry, record, projector) }),
        });
      })
      .sort((left, right) => left.id.localeCompare(right.id)),
  );
}

function interceptorOf(record: OwnedPluginContribution): RunInterceptor | undefined {
  if (record.kind !== 'interceptor') {
    return undefined;
  }
  const contribution = objectOf(record.value);
  if (typeof record.value === 'function' || typeof contribution?.agentExtension === 'function') {
    return undefined;
  }
  const interceptor = contribution?.runInterceptor;
  const descriptor = objectOf(interceptor);
  if (
    typeof descriptor?.id !== 'string' ||
    descriptor.id.length === 0 ||
    typeof descriptor.order !== 'number' ||
    !Number.isFinite(descriptor.order) ||
    typeof descriptor.attach !== 'function'
  ) {
    throw new PluginEventInterceptorGenerationError(
      'PLUGIN_INTERCEPTOR_CONTRIBUTION_INVALID',
      `插件 ${record.plugin.id} 的拦截器贡献 ${record.id} 形态非法。`,
    );
  }
  return interceptor as RunInterceptor;
}

function ownedInterceptorsOf(
  records: readonly OwnedPluginContribution[],
): readonly OwnedInterceptor[] {
  const owned = new Map<RunInterceptor, { owner: string; records: OwnedPluginContribution[] }>();
  for (const record of records) {
    const interceptor = interceptorOf(record);
    if (interceptor === undefined) {
      continue;
    }
    const known = owned.get(interceptor);
    if (known !== undefined && known.owner !== record.plugin.id) {
      throw new PluginEventInterceptorGenerationError(
        'PLUGIN_INTERCEPTOR_OWNER_CONFLICT',
        `同一拦截器不能由 ${known.owner} 与 ${record.plugin.id} 共同注册。`,
      );
    }
    if (known === undefined) {
      owned.set(interceptor, { owner: record.plugin.id, records: [record] });
    } else {
      known.records.push(record);
    }
  }
  return [...owned].map(([interceptor, value]) => ({ interceptor, ...value }));
}

/** Runtime 内所有 interceptor 消费者共用同一套 owner、冲突、顺序与 generation 判据。 */
export function materializePluginRunInterceptors(
  registry: PluginContributionRegistry,
  records: readonly OwnedPluginContribution[],
): readonly RunInterceptor[] {
  const ids = new Map<string, string>();
  return Object.freeze(
    ownedInterceptorsOf(records)
      .map(({ interceptor, owner, records: ownedRecords }) => {
        const known = ids.get(interceptor.id);
        if (known !== undefined && known !== owner) {
          throw new PluginEventInterceptorGenerationError(
            'PLUGIN_INTERCEPTOR_OWNER_CONFLICT',
            `拦截器贡献冲突 ${interceptor.id}：${known} 与 ${owner}。`,
          );
        }
        ids.set(interceptor.id, owner);
        return guardedRunInterceptor(registry, ownedRecords, interceptor);
      })
      .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id)),
  );
}

/** 从一份 frozen generation 同时物化事件声明/投影器与运行拦截器。 */
export function materializePluginEventInterceptorGeneration(
  snapshot: PluginContributionGenerationSnapshot,
): MaterializedPluginEventInterceptorGeneration {
  const registry = snapshot.registry;
  if (registry === undefined) {
    return Object.freeze({ events: Object.freeze([]), interceptors: Object.freeze([]) });
  }
  const records = registry.list();
  const interceptors = ownedInterceptorsOf(records);
  for (const { interceptor, records: ownedRecords } of interceptors) {
    for (const record of ownedRecords) {
      interceptorDeclarationOf(registry, record, interceptor);
    }
  }
  return Object.freeze({
    events: eventContributionsOf(registry, records),
    interceptors: materializePluginRunInterceptors(registry, records),
  });
}

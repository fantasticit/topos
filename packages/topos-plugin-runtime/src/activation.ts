import {
  CONNECTION_CONTRIBUTION_KIND,
  CONNECTION_CONTRIBUTION_ID,
  isConnectionContribution,
} from '@topos/plugin-contract';
import type { ToposPluginManifest } from '@topos/plugin-contract';
import {
  guardModelVisibleProjector,
  registerExtensionReplayPayload,
  registerModelVisibleEvent,
  type ModelVisibleProjector,
} from '@topos/core/extension';
import type {
  PluginIdentity,
  PluginRegistrar,
  RegistrationHandle,
  ToposPluginModule,
} from '@topos/plugin-node-api';

import { activationFailureHasLeaks, PluginActivationRollbackError } from './activation-failure.js';
import { platformControlViolationOf } from './control-contract.js';
import type { PluginProjectionDroppedNotice } from './projection-diagnostics.js';
import { createScopeEpoch } from './scope.js';

export type PluginActivationFailureState = 'failed' | 'disabled-with-leaks';

export interface PluginContributionSink {
  register(
    plugin: PluginIdentity,
    kind: string,
    id: string,
    value: unknown,
    declaration?: unknown,
  ): () => void;
  beginActivation?(plugin: PluginIdentity, manifest: ToposPluginManifest): void;
  completeActivation?(plugin: PluginIdentity): void | Promise<void>;
  failActivation?(plugin: PluginIdentity, state?: PluginActivationFailureState): void;
  drain?(plugin: PluginIdentity): Promise<unknown>;
  /** 插件投影被守卫丢弃时的诊断出口；每份登记至多报一次，缺席即静默降级。 */
  projectionDropped?(notice: PluginProjectionDroppedNotice): void;
}

export interface PluginActivationRequest extends ToposPluginModule {
  readonly manifest: ToposPluginManifest;
  readonly generation: number;
  readonly contributionSink?: PluginContributionSink;
}

export interface PluginActivation {
  readonly plugin: PluginIdentity;
  readonly registrations: readonly RegistrationHandle[];
  readonly contributions: readonly PluginContribution[];
  readonly missingDeclarations: readonly string[];
  revoke(): Promise<void>;
}

export interface PluginContribution {
  readonly kind: string;
  readonly id: string;
  readonly value: unknown;
  readonly declaration?: unknown;
}

export class PluginActivationError extends Error {
  readonly code:
    'PLUGIN_UNDECLARED' | 'PLUGIN_CONTRIBUTION_CONFLICT' | 'PLUGIN_CONTRIBUTION_INVALID';

  constructor(code: PluginActivationError['code'], message: string) {
    super(message);
    this.name = 'PluginActivationError';
    this.code = code;
  }
}

function idsOf(items: readonly unknown[]): readonly string[] {
  return items.flatMap((item) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return [];
    }
    const id = (item as Readonly<Record<string, unknown>>).id;
    return typeof id === 'string' ? [id] : [];
  });
}

function declaredKeys(manifest: ToposPluginManifest): ReadonlySet<string> {
  const declarations = manifest.declares;
  return new Set([
    ...(manifest.connection && manifest.connection.kind !== 'none'
      ? [`${CONNECTION_CONTRIBUTION_KIND}:${CONNECTION_CONTRIBUTION_ID}`]
      : []),
    ...idsOf(declarations.tools).map((id) => `tool:${id}`),
    ...idsOf(declarations.prompts).map((id) => `prompt:${id}`),
    ...declarations.controls.map((id) => `control:${id}`),
    ...(declarations.topics ?? []).map((id) => `topic:${id}`),
    ...idsOf(declarations.surfaces).map((id) => `surface:${id}`),
    ...idsOf(declarations.appActions).map((id) => `app-action:${id}`),
    ...idsOf(declarations.catalogs ?? []).map((id) => `catalog:${id}`),
    ...idsOf(declarations.cliCommands ?? []).map((id) => `cli-command:${id}`),
    ...idsOf(declarations.diagnostics ?? []).map((id) => `diagnostic:${id}`),
    ...idsOf(declarations.storageMaintenance ?? []).map((id) => `storage-maintenance:${id}`),
    ...idsOf(declarations.events).map((id) => `event:${id}`),
    ...idsOf(declarations.interceptors).map((id) => `interceptor:${id}`),
    ...idsOf(declarations.inputTransforms ?? []).map((id) => `input-transform:${id}`),
    ...idsOf(declarations.runs ?? []).map((id) => `run:${id}`),
    ...idsOf(declarations.previewProviders ?? []).map((id) => `preview-provider:${id}`),
    ...idsOf(declarations.lifecycles ?? []).map((id) => `lifecycle:${id}`),
    ...idsOf(declarations.experts ?? []).map((id) => `expert:${id}`),
    ...idsOf(declarations.expertPackageProjections ?? []).map(
      (id) => `expert-package-projection:${id}`,
    ),
    ...idsOf(declarations.sessionProjections ?? []).map((id) => `session-projection:${id}`),
    ...idsOf(declarations.sessionPolicies ?? []).map((id) => `session-policy:${id}`),
    ...idsOf(declarations.sessionInputs ?? []).map((id) => `session-input:${id}`),
    ...idsOf(declarations.sessionContexts ?? []).map((id) => `session-context:${id}`),
    ...idsOf(declarations.summonProviders ?? []).map((id) => `summon-provider:${id}`),
    ...idsOf(declarations.backgroundServices).map((id) => `background-service:${id}`),
    ...idsOf(declarations.providedSlots).map((id) => `provided-slot:${id}`),
    ...idsOf(declarations.consumedSlots).map((id) => `consumed-slot:${id}`),
  ]);
}

/** 注册期契约门：control 与 connection 共用声明后校验模式，不合格即激活失败（fail-closed）。 */
function assertContributionContract(
  plugin: PluginIdentity,
  kind: string,
  id: string,
  value: unknown,
): void {
  if (kind === CONNECTION_CONTRIBUTION_KIND && !isConnectionContribution(value)) {
    throw new PluginActivationError(
      'PLUGIN_CONTRIBUTION_INVALID',
      `插件 ${plugin.id} 注册的连接实现不符合公开契约。`,
    );
  }
  if (kind !== 'control') {
    return;
  }
  const violation = platformControlViolationOf(id, value);
  if (violation !== undefined) {
    throw new PluginActivationError(
      'PLUGIN_CONTRIBUTION_INVALID',
      `插件 ${plugin.id} 注册的 control:${id} ${violation}。`,
    );
  }
}

function declarationOf(manifest: ToposPluginManifest, kind: string, id: string): unknown {
  if (kind !== 'tool') {
    return undefined;
  }
  return manifest.declares.tools.find((declaration) => declaration.id === id);
}

function contributionOf(kind: string, id: string, value: unknown, declaration: unknown) {
  return Object.freeze({
    kind,
    id,
    value,
    ...(declaration === undefined ? {} : { declaration }),
  });
}

function registration(
  plugin: PluginIdentity,
  contributionKind: string,
  contributionId: string,
  revokeContribution: () => void | Promise<void>,
): RegistrationHandle {
  const scope = Object.freeze({ kind: 'process' as const, id: plugin.id, epoch: 0 });
  let revoking: Promise<void> | undefined;
  return Object.freeze({
    plugin,
    scope,
    contributionKind,
    contributionId,
    revoke() {
      revoking ??= Promise.resolve().then(revokeContribution);
      return revoking;
    },
  });
}

function objectOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function drainErrorsOf(value: unknown): readonly unknown[] {
  const result = objectOf(value);
  return result?.state === 'disabled-with-leaks' && Array.isArray(result.errors)
    ? result.errors
    : [];
}

/**
 * 插件投影器一律套 core 的投影守卫：拼接即按次降级成「投影器不在场」。降级本身仍是静默的
 * 正确行为，但**同一份登记的第一次**经 `onDropped` 说出来——否则伪造投影在任何地方都不留痕。
 */
function guardedPluginProjector(
  contributionId: string,
  project: ModelVisibleProjector<unknown>,
  onDropped: (() => void) | undefined,
): ModelVisibleProjector {
  let reported = false;
  const guarded = guardModelVisibleProjector(contributionId, project, () => {
    if (!reported) {
      reported = true;
      onDropped?.();
    }
  });
  return guarded as unknown as ModelVisibleProjector;
}

function projectionDroppedReporter(
  sink: PluginContributionSink | undefined,
  plugin: PluginIdentity,
  eventType: string,
): () => void {
  const { id: pluginId, version, generation } = plugin;
  return () => sink?.projectionDropped?.({ pluginId, version, generation, eventType });
}

/** 已声明贡献的两处登记（运行期投影 / 重放 + 贡献账本），任一失败即逆序撤销已登记的部分。 */
function registerDeclared(
  sink: PluginContributionSink | undefined,
  plugin: PluginIdentity,
  contribution: PluginContribution,
): {
  readonly revokeFromRuntime: readonly (() => void)[];
  readonly revokeFromSink: (() => void) | undefined;
} {
  const { kind, id, value, declaration } = contribution;
  let revokeFromRuntime: readonly (() => void)[] = [];
  let revokeFromSink: (() => void) | undefined;
  try {
    revokeFromRuntime = runtimeRegistrations(
      kind,
      id,
      value,
      projectionDroppedReporter(sink, plugin, id),
    );
    revokeFromSink = sink?.register(plugin, kind, id, value, declaration);
  } catch (error) {
    revokeFromSink?.();
    for (const revoke of [...revokeFromRuntime].reverse()) {
      revoke();
    }
    throw error;
  }
  return { revokeFromRuntime, revokeFromSink };
}

function runtimeRegistrations(
  contributionKind: string,
  contributionId: string,
  value: unknown,
  onDropped?: () => void,
): readonly (() => void)[] {
  if (contributionKind !== 'event') {
    return [];
  }
  const descriptor = objectOf(value);
  const project = typeof value === 'function' ? value : descriptor?.project;
  const replayEntry = descriptor?.replayEntry;
  const replayPayload = descriptor?.replayPayload;
  if (
    typeof project !== 'function' &&
    typeof replayEntry !== 'function' &&
    typeof replayPayload !== 'function'
  ) {
    throw new TypeError(`事件 ${contributionId} 的贡献必须提供模型或观察投影函数。`);
  }
  const registrations: (() => void)[] = [];
  try {
    if (typeof project === 'function') {
      registrations.push(
        registerModelVisibleEvent(
          contributionId,
          guardedPluginProjector(
            contributionId,
            project as ModelVisibleProjector<unknown>,
            onDropped,
          ),
        ),
      );
    }
    if (typeof replayPayload === 'function') {
      registrations.push(registerExtensionReplayPayload(contributionId, replayPayload as never));
    }
    return registrations;
  } catch (error) {
    for (const revoke of [...registrations].reverse()) {
      revoke();
    }
    throw error;
  }
}

async function revokeRegistrationParts(
  parts: readonly ((() => void | Promise<void>) | undefined)[],
): Promise<void> {
  const errors: unknown[] = [];
  for (const part of [...parts].reverse()) {
    if (part === undefined) {
      continue;
    }
    try {
      await part();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, `回收插件贡献时发生 ${String(errors.length)} 个错误。`);
  }
}

async function revokeReverse(handles: readonly RegistrationHandle[]): Promise<readonly unknown[]> {
  const errors: unknown[] = [];
  for (const handle of [...handles].reverse()) {
    try {
      await handle.revoke();
    } catch (error) {
      errors.push(error);
    }
  }
  return errors;
}

async function revokeActivation(
  plugin: PluginIdentity,
  expire: () => void,
  sink: PluginContributionSink | undefined,
  handles: readonly RegistrationHandle[],
): Promise<void> {
  expire();
  const errors: unknown[] = [];
  try {
    errors.push(...drainErrorsOf(await sink?.drain?.(plugin)));
  } catch (error) {
    errors.push(error);
  }
  errors.push(...(await revokeReverse(handles)));
  if (errors.length > 0) {
    throw new AggregateError(errors, `插件 ${plugin.id} 的贡献未能全部回收。`);
  }
}

function identityOf(request: PluginActivationRequest): PluginIdentity {
  return Object.freeze({
    id: request.manifest.id,
    version: request.manifest.version,
    generation: request.generation,
  });
}

function missingDeclarationsOf(
  declared: ReadonlySet<string>,
  contributions: readonly PluginContribution[],
): readonly string[] {
  const registered = new Set(contributions.map((one) => `${one.kind}:${one.id}`));
  return [...declared].filter((key) => !registered.has(key)).sort();
}

export async function activatePlugin(request: PluginActivationRequest): Promise<PluginActivation> {
  const plugin = identityOf(request);
  const handles: RegistrationHandle[] = [];
  const contributions: PluginContribution[] = [];
  const declared = declaredKeys(request.manifest);
  const scope = createScopeEpoch('process', plugin.id);
  request.contributionSink?.beginActivation?.(plugin, request.manifest);
  const registrar: PluginRegistrar = Object.freeze({
    plugin,
    manifest: request.manifest,
    register(
      contributionKind: string,
      contributionId: string,
      value: unknown,
      revokeContribution: () => void | Promise<void> = () => {},
    ) {
      scope.handle().assertActive();
      const key = `${contributionKind}:${contributionId}`;
      if (contributions.some((one) => `${one.kind}:${one.id}` === key)) {
        throw new PluginActivationError(
          'PLUGIN_CONTRIBUTION_CONFLICT',
          `插件 ${plugin.id} 重复注册贡献 ${key}。`,
        );
      }
      assertContributionContract(plugin, contributionKind, contributionId, value);
      if (!declared.has(key)) {
        const handle = registration(plugin, contributionKind, contributionId, revokeContribution);
        handles.push(handle);
        contributions.push(contributionOf(contributionKind, contributionId, value, undefined));
        return handle;
      }
      const declaration = declarationOf(request.manifest, contributionKind, contributionId);
      const { revokeFromRuntime, revokeFromSink } = registerDeclared(
        request.contributionSink,
        plugin,
        { kind: contributionKind, id: contributionId, value, declaration },
      );
      const handle = registration(plugin, contributionKind, contributionId, () =>
        revokeRegistrationParts([revokeContribution, ...revokeFromRuntime, revokeFromSink]),
      );
      handles.push(handle);
      contributions.push(contributionOf(contributionKind, contributionId, value, declaration));
      return handle;
    },
  });

  try {
    await request.activate(registrar);
    const extra = contributions.find((one) => !declared.has(`${one.kind}:${one.id}`));
    if (extra !== undefined) {
      throw new PluginActivationError(
        'PLUGIN_UNDECLARED',
        `插件 ${plugin.id} 注册了未声明的贡献 ${extra.kind}:${extra.id}。`,
      );
    }
    await request.contributionSink?.completeActivation?.(plugin);
  } catch (error) {
    scope.expire();
    const rollbackErrors = await revokeReverse(handles);
    const hasLeaks = activationFailureHasLeaks(error) || rollbackErrors.length > 0;
    request.contributionSink?.failActivation?.(plugin, hasLeaks ? 'disabled-with-leaks' : 'failed');
    if (rollbackErrors.length > 0) {
      throw new PluginActivationRollbackError(
        [error, ...rollbackErrors],
        `插件 ${plugin.id} 激活失败，且回滚期间发生 ${rollbackErrors.length} 个错误。`,
        error,
      );
    }
    throw error;
  }

  let revoking: Promise<void> | undefined;
  const missingDeclarations = missingDeclarationsOf(declared, contributions);
  return Object.freeze({
    plugin,
    registrations: Object.freeze([...handles]),
    contributions: Object.freeze([...contributions]),
    missingDeclarations: Object.freeze(missingDeclarations),
    revoke() {
      revoking ??= revokeActivation(
        plugin,
        () => scope.expire(),
        request.contributionSink,
        handles,
      );
      return revoking;
    },
  });
}

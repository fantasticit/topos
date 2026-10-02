import type { ToposPluginManifest } from '@topos/plugin-contract';
import {
  fabricatedStrings,
  registerExtensionReplayPayload,
  registerModelVisibleEvent,
  type ModelVisibleProjector,
  type Projection,
} from '@topos/core/extension';
import type {
  PluginIdentity,
  PluginRegistrar,
  RegistrationHandle,
  ToposPluginModule,
} from '@topos/plugin-node-api';

import { createScopeEpoch } from './scope.js';

export interface PluginContributionSink {
  register(plugin: PluginIdentity, kind: string, id: string, value: unknown): () => void;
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
}

export class PluginActivationError extends Error {
  readonly code: 'PLUGIN_UNDECLARED' | 'PLUGIN_CONTRIBUTION_CONFLICT';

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
    ...idsOf(declarations.tools).map((id) => `tool:${id}`),
    ...idsOf(declarations.prompts).map((id) => `prompt:${id}`),
    ...declarations.controls.map((id) => `control:${id}`),
    ...idsOf(declarations.surfaces).map((id) => `surface:${id}`),
    ...idsOf(declarations.appActions).map((id) => `app-action:${id}`),
    ...idsOf(declarations.catalogs ?? []).map((id) => `catalog:${id}`),
    ...idsOf(declarations.cliCommands ?? []).map((id) => `cli-command:${id}`),
    ...idsOf(declarations.diagnostics ?? []).map((id) => `diagnostic:${id}`),
    ...idsOf(declarations.events).map((id) => `event:${id}`),
    ...idsOf(declarations.interceptors).map((id) => `interceptor:${id}`),
    ...idsOf(declarations.inputTransforms ?? []).map((id) => `input-transform:${id}`),
    ...idsOf(declarations.runs ?? []).map((id) => `run:${id}`),
    ...idsOf(declarations.expertPackageProjections ?? []).map(
      (id) => `expert-package-projection:${id}`,
    ),
    ...idsOf(declarations.sessionProjections ?? []).map((id) => `session-projection:${id}`),
    ...idsOf(declarations.sessionPolicies ?? []).map((id) => `session-policy:${id}`),
    ...idsOf(declarations.backgroundServices).map((id) => `background-service:${id}`),
    ...idsOf(declarations.providedSlots).map((id) => `provided-slot:${id}`),
    ...idsOf(declarations.consumedSlots).map((id) => `consumed-slot:${id}`),
  ]);
}

function registration(
  plugin: PluginIdentity,
  contributionKind: string,
  contributionId: string,
  revokeContribution: () => void | Promise<void>,
): RegistrationHandle {
  const scope = Object.freeze({ kind: 'process' as const, id: plugin.id, epoch: 0 });
  let revoked = false;
  return Object.freeze({
    plugin,
    scope,
    contributionKind,
    contributionId,
    async revoke() {
      if (revoked) {
        return;
      }
      revoked = true;
      await revokeContribution();
    },
  });
}

function objectOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function runtimeRegistrations(
  contributionKind: string,
  contributionId: string,
  value: unknown,
): readonly (() => void)[] {
  if (contributionKind !== 'event') {
    return [];
  }
  const descriptor = objectOf(value);
  const project = typeof value === 'function' ? value : descriptor?.project;
  if (typeof project !== 'function') {
    throw new TypeError(`模型可见事件 ${contributionId} 的贡献必须是投影函数。`);
  }
  const projector = project as ModelVisibleProjector<unknown>;
  const guarded = (event: unknown): Projection | undefined => {
    const projection = projector(event);
    return fabricatedStrings(event, projection).length === 0 ? projection : undefined;
  };
  const registrations = [
    registerModelVisibleEvent(contributionId, guarded as unknown as ModelVisibleProjector),
  ];
  try {
    if (typeof descriptor?.replayPayload === 'function') {
      registrations.push(
        registerExtensionReplayPayload(contributionId, descriptor.replayPayload as never),
      );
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

export async function activatePlugin(request: PluginActivationRequest): Promise<PluginActivation> {
  const plugin = Object.freeze({
    id: request.manifest.id,
    version: request.manifest.version,
    generation: request.generation,
  });
  const handles: RegistrationHandle[] = [];
  const contributions: PluginContribution[] = [];
  const scope = createScopeEpoch('process', plugin.id);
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
      let revokeFromRuntime: readonly (() => void)[] = [];
      let revokeFromSink: (() => void) | undefined;
      try {
        revokeFromRuntime = runtimeRegistrations(contributionKind, contributionId, value);
        revokeFromSink = request.contributionSink?.register(
          plugin,
          contributionKind,
          contributionId,
          value,
        );
      } catch (error) {
        revokeFromSink?.();
        for (const revoke of [...revokeFromRuntime].reverse()) {
          revoke();
        }
        throw error;
      }
      const handle = registration(plugin, contributionKind, contributionId, () =>
        revokeRegistrationParts([revokeContribution, ...revokeFromRuntime, revokeFromSink]),
      );
      handles.push(handle);
      contributions.push(Object.freeze({ kind: contributionKind, id: contributionId, value }));
      return handle;
    },
  });

  try {
    await request.activate(registrar);
    const declared = declaredKeys(request.manifest);
    const extra = contributions.find((one) => !declared.has(`${one.kind}:${one.id}`));
    if (extra !== undefined) {
      throw new PluginActivationError(
        'PLUGIN_UNDECLARED',
        `插件 ${plugin.id} 注册了未声明的贡献 ${extra.kind}:${extra.id}。`,
      );
    }
  } catch (error) {
    scope.expire();
    const rollbackErrors = await revokeReverse(handles);
    if (rollbackErrors.length > 0) {
      throw new AggregateError(
        [error, ...rollbackErrors],
        `插件 ${plugin.id} 激活失败，且回滚期间发生 ${rollbackErrors.length} 个错误。`,
        { cause: error },
      );
    }
    throw error;
  }

  let revoked = false;
  const registered = new Set(contributions.map((one) => `${one.kind}:${one.id}`));
  const missingDeclarations = [...declaredKeys(request.manifest)]
    .filter((key) => !registered.has(key))
    .sort();
  return Object.freeze({
    plugin,
    registrations: Object.freeze([...handles]),
    contributions: Object.freeze([...contributions]),
    missingDeclarations: Object.freeze(missingDeclarations),
    async revoke() {
      if (revoked) {
        return;
      }
      revoked = true;
      scope.expire();
      const errors = await revokeReverse(handles);
      if (errors.length > 0) {
        throw new AggregateError(errors, `插件 ${plugin.id} 的贡献未能全部回收。`);
      }
    },
  });
}

import type { ToposPluginManifest } from '@topos/plugin-contract';
import type {
  PluginIdentity,
  PluginRegistrar,
  RegistrationHandle,
  ToposPluginModule,
} from '@topos/plugin-node-api';

import { createScopeEpoch } from './scope.js';

export interface PluginActivationRequest extends ToposPluginModule {
  readonly manifest: ToposPluginManifest;
  readonly generation: number;
}

export interface PluginActivation {
  readonly plugin: PluginIdentity;
  readonly registrations: readonly RegistrationHandle[];
  revoke(): Promise<void>;
}

interface OwnedRegistration extends RegistrationHandle {
  readonly contributionKind: string;
  readonly contributionId: string;
}

function registration(
  plugin: PluginIdentity,
  contributionKind: string,
  contributionId: string,
  revokeContribution: () => void | Promise<void>,
): OwnedRegistration {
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
  const handles: OwnedRegistration[] = [];
  const scope = createScopeEpoch('process', plugin.id);
  const registrar: PluginRegistrar = Object.freeze({
    plugin,
    manifest: request.manifest,
    register(
      contributionKind: string,
      contributionId: string,
      revokeContribution: () => void | Promise<void>,
    ) {
      scope.handle().assertActive();
      const handle = registration(
        plugin,
        contributionKind,
        contributionId,
        revokeContribution,
      );
      handles.push(handle);
      return handle;
    },
  });

  try {
    await request.activate(registrar);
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
  return Object.freeze({
    plugin,
    registrations: Object.freeze([...handles]),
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

import path from 'node:path';

import type { DocStore } from '@topos/core';
import { createPluginProcessAccessProvider } from '../process-capability-provider.js';
import type { PluginDataScopeIdentity, PluginIdentity } from '../index.js';
import type { PluginProcessAccessProvider } from '../process-supervisor.js';
import { createNodeProcessExecutableResolver } from './process-executable-resolver.js';
import type { ProcessExecutableResolver } from './process-executable-resolver.js';
import { createProcessGrantLedger } from './process-grant-ledger.js';
import type { ProcessDeploymentCeilingV1 } from './process-policy-broker.js';
import {
  createNodeProcessPolicy,
  type NodeProcessBackendPort,
  type NodeProcessCatalogEntryV1,
} from './process-policy.js';
import { createNodeProcessSupervisor } from './supervisor.js';

const EMPTY_DEPLOYMENT: ProcessDeploymentCeilingV1 = Object.freeze({
  version: 1,
  executables: Object.freeze([]),
});

export interface NodeProcessPlatformOptions {
  readonly docs: DocStore;
  readonly catalogOf: (plugin: PluginIdentity) => NodeProcessCatalogEntryV1 | undefined;
  readonly home: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly deployment?: ProcessDeploymentCeilingV1 | undefined;
  readonly resolver?: ProcessExecutableResolver | undefined;
  readonly backend?: NodeProcessBackendPort | undefined;
  readonly now?: (() => Date) | undefined;
  readonly workspaceRootOf?:
    ((scope: PluginDataScopeIdentity) => string | Promise<string>) | undefined;
}

export interface NodeProcessPlatform {
  readonly provider: PluginProcessAccessProvider;
  readonly policy: ReturnType<typeof createNodeProcessPolicy>;
  closeScope(scope: PluginDataScopeIdentity): Promise<void>;
  close(): Promise<void>;
}

function defaultBackend(): NodeProcessBackendPort {
  const supervisor = createNodeProcessSupervisor({
    async resolveProgram(command) {
      if (!path.isAbsolute(command)) {
        throw new Error('process broker 必须向 backend 交付 canonical absolute path。');
      }
      return command;
    },
  });
  return {
    launch: (_authorized, launch) => supervisor.launch(launch),
    dispose: () => supervisor.dispose(),
  };
}

/** Node 组合根共享的完整 process policy；不给 deployment/grant 时在解析和启动前拒绝。 */
export function createNodeProcessPlatform(
  options: NodeProcessPlatformOptions,
): NodeProcessPlatform {
  const policy = createNodeProcessPolicy({
    ledger: createProcessGrantLedger(options.docs, options.now),
    resolver: options.resolver ?? createNodeProcessExecutableResolver(),
    backend: options.backend ?? defaultBackend(),
    deployment: options.deployment ?? EMPTY_DEPLOYMENT,
    catalogOf: options.catalogOf,
    home: options.home,
    environment: options.environment,
  });
  const provider = createPluginProcessAccessProvider({
    ...(options.workspaceRootOf === undefined ? {} : { workspaceRootOf: options.workspaceRootOf }),
    launcher: async ({ plugin, scope, launch, resolveWorkspaceCwd }) => {
      const result = await policy.launch({ plugin, scope, launch, resolveWorkspaceCwd });
      if (!result.ok) {
        throw Object.assign(new Error(`process capability 拒绝启动：${result.code}`), {
          code: result.code,
        });
      }
      return result.handle;
    },
  });
  return Object.freeze({
    provider,
    policy,
    closeScope: (scope: PluginDataScopeIdentity) => policy.closeScope(scope),
    close: () => policy.dispose(),
  });
}

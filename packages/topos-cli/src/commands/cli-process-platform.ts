import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import type { ProcessContext } from '@topos/core';
import type { PluginIdentity, PluginProcessRunAttachmentProvider } from '@topos/plugin-node-api';
import {
  createNodeProcessPlatform,
  type NodeProcessBackendPort,
  type ProcessDeploymentCeilingV1,
  type ProcessExecutableResolver,
} from '@topos/plugin-node-api/node';
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';
import type { PluginContributionRegistry } from '@topos/plugin-runtime';

import { openCliPluginProcessInvocation } from './plugin-process-access.js';

export interface CliProcessPlatformOptions {
  readonly runtime: ProcessContext;
  readonly catalog: readonly PluginRuntimeCatalogEntry[];
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly deployment?: ProcessDeploymentCeilingV1 | undefined;
  readonly resolver?: ProcessExecutableResolver | undefined;
  readonly backend?: NodeProcessBackendPort | undefined;
}

/** CLI 组合根只注入 catalog、存储与环境；缺省不签发任何 executable grant。 */
export function createCliProcessPlatform(options: CliProcessPlatformOptions) {
  const workspaceRoots = new Map<string, string>();
  const platform = createNodeProcessPlatform({
    docs: options.runtime.docs,
    home: options.runtime.home,
    environment: options.environment,
    catalogOf: (plugin) => {
      const entry = options.catalog.find(
        (candidate) =>
          candidate.manifest.id === plugin.id && candidate.manifest.version === plugin.version,
      );
      return entry?.source === 'bundled' ? { ...entry, source: entry.source } : undefined;
    },
    ...(options.deployment === undefined ? {} : { deployment: options.deployment }),
    ...(options.resolver === undefined ? {} : { resolver: options.resolver }),
    ...(options.backend === undefined ? {} : { backend: options.backend }),
    workspaceRootOf: async (scope) => {
      const expected = workspaceRoots.get(scope.id);
      if (expected === undefined || (await realpath(expected)) !== expected) {
        throw new Error('CLI process run attachment 的工作目录已失效。');
      }
      return expected;
    },
  });
  return Object.freeze({
    ...platform,
    runs(
      plugin: PluginIdentity,
      registry?: PluginContributionRegistry,
    ): PluginProcessRunAttachmentProvider {
      return Object.freeze({
        async open({
          runId,
          workspaceRoot,
        }: Parameters<PluginProcessRunAttachmentProvider['open']>[0]) {
          if (!path.isAbsolute(workspaceRoot) || !(await stat(workspaceRoot)).isDirectory()) {
            throw new Error('CLI process run attachment 要求现存绝对目录。');
          }
          const canonical = await realpath(workspaceRoot);
          const invocation = openCliPluginProcessInvocation(plugin, runId, platform.provider, {
            registry,
            closeScope: platform.closeScope,
          });
          const identity = invocation.scope.assertActive();
          workspaceRoots.set(identity.id, canonical);
          let closed = false;
          return Object.freeze({
            processes: invocation.access,
            async close() {
              if (closed) {
                return;
              }
              closed = true;
              workspaceRoots.delete(identity.id);
              await invocation.close();
            },
          });
        },
      });
    },
  });
}

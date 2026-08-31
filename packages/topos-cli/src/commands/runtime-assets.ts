import {
  expertsWithPlugins,
  parseAssetSelectionRef,
  readSessionAssetSelection,
  resolvePluginAssetOwner,
  type ExpertPackageCollection,
  type KernelPluginExpertContribution,
  type KernelPluginRegistrar,
  type SummonRef,
  type WorkspaceContext,
} from '@topos/core';
import { builtinExpertPackages } from '@topos/experts';
import { expertPackageDefaults } from './expert-package-defaults.js';
import type { EnvTable } from './config.js';
import { enabledPluginCapabilities } from './plugin-capabilities.js';

const builtin = new Map<string, Promise<ExpertPackageCollection>>();

/** 组合根只提供资产与选择事实；兼容旧选择的语义由各插件目录解析器处理。 */
export async function runtimeAssetsOf(
  workspace: WorkspaceContext,
  sessionId: string,
  options: {
    readonly env?: EnvTable | undefined;
    readonly pluginExperts?: readonly KernelPluginExpertContribution[] | undefined;
    readonly pluginControlMethods?: KernelPluginRegistrar['controlMethods'] | undefined;
    readonly pluginCapabilities?: KernelPluginRegistrar['capabilities'] | undefined;
  },
) {
  const defaults = expertPackageDefaults(options.pluginCapabilities ?? []);
  const key = JSON.stringify(defaults);
  let source = builtin.get(key);
  if (source === undefined) {
    source = builtinExpertPackages(defaults);
    builtin.set(key, source);
  }
  const collection = await source;
  const experts = expertsWithPlugins(workspace.experts, [
    ...collection.expertSources,
    ...(options.pluginExperts ?? []),
  ]);
  const state = await readSessionAssetSelection(workspace, sessionId);
  let selection: SummonRef | undefined = state.state === 'selected' ? state.selection : undefined;
  if (state.state === 'missing' || state.state === 'legacy') {
    const candidates: SummonRef[] = [];
    for (const entry of options.pluginControlMethods ?? []) {
      if (entry.contribution.catalog !== 'asset-selection') {
        continue;
      }
      const raw = await entry.contribution.run(
        {
          process: workspace.process,
          adapters: {
            host: {
              environment: options.env ?? {},
              assets: async () => ({ packages: collection.packages }),
              openWorkspace: async () => workspace,
            },
          },
        },
        { workspaceId: workspace.scope.workspaceId, sessionId, raw: state.raw },
      );
      if (raw !== null && raw !== undefined) {
        candidates.push(parseAssetSelectionRef(raw));
      }
    }
    if (candidates.length > 1) {
      throw new Error('多个插件同时提供会话选择，无法确定唯一来源。');
    }
    selection = candidates[0];
  }
  if (selection !== undefined) {
    selection = resolvePluginAssetOwner(
      selection,
      options.pluginCapabilities ?? [],
      enabledPluginCapabilities(options.pluginCapabilities ?? [], options.env ?? {}),
    );
  }
  return {
    packages: collection.packages,
    experts,
    ...(selection === undefined ? {} : { selection }),
  };
}

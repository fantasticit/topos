import {
  capturePluginContributionGenerationSnapshot,
  materializePluginEventInterceptorGeneration,
  materializePluginExecutionGeneration,
  materializePluginExpertGeneration,
  materializePluginPromptCommandGeneration,
  type MaterializedPluginEventInterceptorGeneration,
  type MaterializedPluginExecutionGeneration,
  type MaterializedPluginExpertGeneration,
  type MaterializedPluginPromptCommandGeneration,
  type PluginContributionGenerationSnapshot,
  type PluginContributionRegistry,
  type PluginExecutionGenerationOptions,
} from '@topos/plugin-runtime';

export interface CliPluginGeneration {
  readonly snapshot: PluginContributionGenerationSnapshot;
  readonly promptCommands: MaterializedPluginPromptCommandGeneration;
  readonly experts: MaterializedPluginExpertGeneration;
  readonly events: MaterializedPluginEventInterceptorGeneration;
  execution(options?: PluginExecutionGenerationOptions): MaterializedPluginExecutionGeneration;
  assertCurrent(): void;
}

/** CLI 的 workspace/session/run 消费面只接收此对象，不得各自重读 live registry。 */
export function materializeCliPluginGeneration(
  snapshot: PluginContributionGenerationSnapshot,
): CliPluginGeneration {
  return Object.freeze({
    snapshot,
    promptCommands: materializePluginPromptCommandGeneration(snapshot),
    experts: materializePluginExpertGeneration(snapshot),
    events: materializePluginEventInterceptorGeneration(snapshot),
    execution: (options: PluginExecutionGenerationOptions = {}) =>
      materializePluginExecutionGeneration(snapshot, options),
    assertCurrent: () => snapshot.assertCurrent(),
  });
}

/** 仅生命周期边界调用一次；后续投影一律复用返回对象。 */
export function captureCliPluginGeneration(
  registry: PluginContributionRegistry | undefined,
  enabledPluginIds?: ReadonlySet<string>,
): CliPluginGeneration {
  return materializeCliPluginGeneration(
    capturePluginContributionGenerationSnapshot(registry, enabledPluginIds),
  );
}

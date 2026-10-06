import {
  materializePluginEventInterceptorGeneration,
  materializePluginExecutionGeneration,
  materializePluginExpertGeneration,
  materializePluginPromptCommandGeneration,
  type MaterializedPluginEventInterceptorGeneration,
  type MaterializedPluginExecutionGeneration,
  type MaterializedPluginExpertGeneration,
  type MaterializedPluginPromptCommandGeneration,
  type PluginContributionGenerationSnapshot,
  type PluginExecutionGenerationOptions,
} from '@topos/plugin-runtime';

export interface HostPluginGenerationProjection {
  readonly promptCommands: MaterializedPluginPromptCommandGeneration;
  readonly experts: MaterializedPluginExpertGeneration;
  readonly events: MaterializedPluginEventInterceptorGeneration;
  readonly execution: MaterializedPluginExecutionGeneration;
  assertCurrent(): void;
}

/**
 * Host 组合根后续各消费面只接收这个对象；这里不捕获 live registry，也不提供旧 loader fallback。
 */
export function materializeHostPluginGeneration(
  snapshot: PluginContributionGenerationSnapshot,
  executionOptions: PluginExecutionGenerationOptions = {},
): HostPluginGenerationProjection {
  return Object.freeze({
    promptCommands: materializePluginPromptCommandGeneration(snapshot),
    experts: materializePluginExpertGeneration(snapshot),
    events: materializePluginEventInterceptorGeneration(snapshot),
    execution: materializePluginExecutionGeneration(snapshot, executionOptions),
    assertCurrent: () => snapshot.assertCurrent(),
  });
}

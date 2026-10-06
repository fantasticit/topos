import type { PluginContributionGenerationSnapshot } from './contribution-generation-snapshot.js';
import {
  materializePluginCommandGeneration,
  type MaterializedPluginCommandGeneration,
} from './cli-commands.js';
import {
  materializePluginPromptGeneration,
  type MaterializedPluginPromptGeneration,
} from './prompt-contributions.js';

export interface MaterializedPluginPromptCommandGeneration extends MaterializedPluginCommandGeneration {
  readonly prompts: MaterializedPluginPromptGeneration;
}

/**
 * 工作区、run 或 REPL 只传入一次捕获的 generation；三个消费面均只读其 frozen registry。
 * 空 generation 返回空闭集，调用者不得据此回退到旧 loader。
 */
export function materializePluginPromptCommandGeneration(
  snapshot: PluginContributionGenerationSnapshot,
): MaterializedPluginPromptCommandGeneration {
  const commands = materializePluginCommandGeneration(snapshot);
  return Object.freeze({
    prompts: materializePluginPromptGeneration(snapshot),
    cli: commands.cli,
    appCommandSources: commands.appCommandSources,
  });
}

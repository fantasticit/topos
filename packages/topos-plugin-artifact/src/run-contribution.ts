import { runContribution, type PluginRunContribution } from '@topos/plugin-node-api';

import { ARTIFACT_CONFIG_KEY, ARTIFACT_PROMPT_FLAG } from './runtime.js';
import { ARTIFACT_DRAFT_TOOL_NAME, ARTIFACT_PUBLISH_TOOL_NAME } from './tools/index.js';

/** Artifact owner 在启用时原子开启自己的提示词节。 */
export function artifactRunContribution(): PluginRunContribution {
  return runContribution({
    materialize: () => ({
      extensions: { [ARTIFACT_CONFIG_KEY]: Object.freeze({}) },
      promptFlags: { [ARTIFACT_PROMPT_FLAG]: true },
      optionalExpertToolNames: [ARTIFACT_PUBLISH_TOOL_NAME, ARTIFACT_DRAFT_TOOL_NAME],
    }),
  });
}

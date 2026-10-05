import { runContribution, type PluginRunContribution } from '@topos/plugin-node-api';

import {
  ARTIFACT_CONFIG_KEY,
  ARTIFACT_PROMPT_FLAG,
  DEFAULT_DRAFTS_DIRNAME,
  DEFAULT_OUTPUT_DIRNAME,
} from './runtime.js';
import { ARTIFACT_DRAFT_TOOL_NAME, ARTIFACT_PUBLISH_TOOL_NAME } from './tools/index.js';

/** Artifact owner 在启用时原子开启自己的提示词节。 */
export function artifactRunContribution(): PluginRunContribution {
  return runContribution({
    platformNeeds: {
      delegatedWritableRootDirnames: [DEFAULT_OUTPUT_DIRNAME, DEFAULT_DRAFTS_DIRNAME],
    },
    materialize: () => ({
      extensions: { [ARTIFACT_CONFIG_KEY]: Object.freeze({}) },
      promptFlags: { [ARTIFACT_PROMPT_FLAG]: true },
      optionalExpertToolNames: [ARTIFACT_PUBLISH_TOOL_NAME, ARTIFACT_DRAFT_TOOL_NAME],
    }),
  });
}

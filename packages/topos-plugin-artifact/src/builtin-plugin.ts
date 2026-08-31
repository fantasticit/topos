import type { KernelPluginDefinition, KernelPluginRegistry } from '@topos/core';
import { ARTIFACT_CLI_COMMAND, LIBRARY_CLI_COMMAND } from './cli/index.js';
import { registerArtifact, ARTIFACT_OUTPUT_ORDER } from './register.js';
import { runArtifactControl } from './control.js';
import { artifactWritableRoots } from './runtime-writable-roots.js';
import { ARTIFACT_EVENT_PRESENTATIONS } from './event-presentation.js';
import {
  ARTIFACT_CONFIG_KEY,
  ARTIFACT_PLUGIN_ID,
  artifactPromptDir,
  artifactPromptFlags,
  artifactToolExtension,
  artifactConfigOf,
} from './runtime.js';

export const ARTIFACT_BUILTIN_PLUGIN: KernelPluginDefinition<KernelPluginRegistry> = {
  manifest: {
    id: ARTIFACT_PLUGIN_ID,
    version: '0.0.1',
    entry: 'dist/plugin-entry.js',
    registers: {
      tools: ['artifact_draft', 'artifact_publish', 'artifact_search', 'artifact_read'],
      events: [],
      interceptors: [
        { id: 'output-collector', order: ARTIFACT_OUTPUT_ORDER, phase: 'preparation' },
      ],
      experts: [],
      ui: ['dist/ui/bundle.js'],
      prompts: [{ id: 'topos_plugin_artifact.main', order: 62, when: 'artifacts' }],
      commands: [],
      capabilities: ['artifact'],
      control: ['search', 'search-all', 'explain', 'retrieve', 'reveal'],
      cli: ['artifact', 'library'],
      runtime: ['artifact.runtime'],
      presentations: ARTIFACT_EVENT_PRESENTATIONS.map((one) => one.id),
    },
  },
  activate(registry) {
    for (const presentation of ARTIFACT_EVENT_PRESENTATIONS) {
      registry.addEventPresentation(presentation);
    }
    registry.addCapability({
      id: 'artifact',
      label: '产物',
      description: '创建、交付并检索运行产生的文件。',
      requires: [],
      expertOptionalTools: ['artifact_publish', 'artifact_draft'],
      pinned: '对话中的产物卡片与资料库依赖此能力。',
    });
    registerArtifact(registry);
    for (const name of ['search', 'search-all', 'explain', 'retrieve', 'reveal']) {
      registry.addControlMethod({
        name,
        run: (context, params) => runArtifactControl(context, name, params),
      });
    }
    registry.addPromptDirectory(artifactPromptDir());
    registry.addCliCommand(ARTIFACT_CLI_COMMAND);
    registry.addCliCommand(LIBRARY_CLI_COMMAND);
    registry.addRuntimeContext({
      id: 'artifact.runtime',
      contribute: async ({ run, config, services }) => {
        const extensions = {
          [ARTIFACT_CONFIG_KEY]:
            config.extensions?.[ARTIFACT_CONFIG_KEY] ??
            services.configuration?.(ARTIFACT_CONFIG_KEY) ??
            {},
        };
        return {
          extraWritableRoots: await artifactWritableRoots(
            run.session.workspace,
            artifactConfigOf({ extensions }) ?? {},
          ),
          extensions,
          toolExtensions: [artifactToolExtension()],
          promptFlags: artifactPromptFlags({ extensions }),
        };
      },
    });
  },
};

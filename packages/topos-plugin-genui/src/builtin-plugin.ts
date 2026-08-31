import type { KernelPluginDefinition, KernelPluginRegistry } from '@topos/core';
import { createGenUiTool } from './tool.js';
import { GENUI_PROMPTS_DIR } from './prompts.js';
import { hostFactsOf, requiredId, submitGenUiAction } from './control.js';
import { panelsOf, pendingGenUiCallsOf } from './panels.js';

export const GENUI_BUILTIN_PLUGIN: KernelPluginDefinition<KernelPluginRegistry> = {
  manifest: {
    id: '@topos/plugin-genui',
    version: '0.0.1',
    entry: 'dist/plugin-entry.js',
    registers: {
      tools: ['genui_render'],
      events: [],
      interceptors: [],
      experts: [],
      ui: ['dist/ui/bundle.js'],
      prompts: [{ id: 'topos_plugin_genui.main', order: 58, when: 'genui' }],
      commands: [],
      capabilities: ['genui'],
      control: ['submit', 'panels'],
      runtime: ['genui.runtime'],
    },
  },
  activate(registry) {
    registry.addCapability({
      id: 'genui',
      label: '生成式界面',
      description: '在对话中使用交互式表单、自测与数据视图。',
      requires: [],
    });
    registry.addPromptDirectory({
      dir: GENUI_PROMPTS_DIR,
      origin: { kind: 'plugin', plugin: '@topos/plugin-genui' },
    });
    registry.addRuntimeContext({
      id: 'genui.runtime',
      async contribute() {
        return { toolExtensions: [() => [createGenUiTool()]], promptFlags: { genui: true } };
      },
    });
    registry.addControlMethod({
      name: 'submit',
      run(context, params) {
        return submitGenUiAction(hostFactsOf(context.adapters.host), params);
      },
    });
    registry.addControlMethod({
      name: 'panels',
      async run(context, params) {
        const facts = hostFactsOf(context.adapters.host);
        const records = await facts.readSessionLog(
          requiredId(params, 'workspaceId'),
          requiredId(params, 'sessionId'),
        );
        const pending = pendingGenUiCallsOf(records);
        return {
          pending:
            typeof params.callId === 'string'
              ? pending.filter((id) => id === params.callId)
              : pending,
          panels: panelsOf(records, typeof params.callId === 'string' ? params.callId : undefined),
        };
      },
    });
  },
};

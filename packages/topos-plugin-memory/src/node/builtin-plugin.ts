import type { KernelPluginDefinition, KernelPluginRegistry } from '@topos/core';
import { MEMORY_EMBEDDING_MODEL_SLOT, MEMORY_ORGANIZER_MODEL_SLOT } from '../model-slots.js';
import { MEMORY_PLUGIN_ID, registerMemory } from '../register.js';
import { memoryPromptDir } from '../index.js';
import { MEMORY_EXECUTIONS_SERVICE, memoryRuntimeContribution } from './runtime-contribution.js';
import { createMemoryProposalExecutionPool, type MemoryProposalExecutionPool } from './work.js';
import { MEMORY_METHODS, runMemoryControl } from './control.js';
import { MEMORY_CONTEXT_EVENT } from '../events.js';

const controls = [...MEMORY_METHODS, 'proposal-settings', 'set-proposal-settings'];

export const MEMORY_BUILTIN_PLUGIN: KernelPluginDefinition<KernelPluginRegistry> = {
  manifest: {
    id: MEMORY_PLUGIN_ID,
    version: '0.0.1',
    entry: 'dist/plugin-entry.js',
    registers: {
      tools: ['memory_write', 'memory_search', 'memory_update', 'memory_remove'],
      events: [MEMORY_CONTEXT_EVENT],
      interceptors: [
        { id: 'memory-injection', order: 140, phase: 'preparation' },
        { id: 'memory-organizer', order: 170, phase: 'preparation' },
      ],
      experts: [],
      ui: ['dist/ui/bundle.js'],
      prompts: [{ id: 'topos_plugin_memory.main', order: 52, when: 'memory' }],
      commands: [],
      capabilities: ['memory'],
      control: controls,
      runtime: ['memory.runtime'],
      services: [MEMORY_EXECUTIONS_SERVICE],
    },
  },
  activate(registry) {
    registry.addScopedService({
      key: MEMORY_EXECUTIONS_SERVICE,
      scope: 'process',
      create: () => createMemoryProposalExecutionPool(),
      dispose: (value) => (value as MemoryProposalExecutionPool).dispose(),
    });
    registry.addCapability({
      id: 'memory',
      label: '记忆',
      description: '保存并检索跨轮次适用的长期信息。',
      pinned: '记忆管理与长期信息检索依赖此能力。',
      requires: [],
      models: [MEMORY_EMBEDDING_MODEL_SLOT, MEMORY_ORGANIZER_MODEL_SLOT],
    });
    registerMemory(registry);
    registry.addPromptDirectory(memoryPromptDir());
    for (const name of controls) {
      registry.addControlMethod({
        name,
        run: (context, params) => runMemoryControl(context, name, params),
      });
    }
    registry.addRuntimeContext({
      id: 'memory.runtime',
      contribute: memoryRuntimeContribution,
    });
  },
};

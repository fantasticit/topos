import { subagentWorkspaceScaffold } from './node/scaffold.js';
import { subagentStatistics } from './node/statistics.js';
import { randomUUID } from 'node:crypto';
import {
  expertDefinitionsOf,
  type KernelPluginDefinition,
  type KernelPluginRegistry,
} from '@topos/core';
import {
  SUBAGENT_CONFIG_KEY,
  SUBAGENT_PLUGIN_ID,
  SUBAGENT_PROMPT_FLAG,
  subagentAgentExtension,
  subagentPromptDir,
  subagentPromptVars,
  type SubagentConfig,
} from './runtime.js';
import { SUBAGENT_REPORT_EVENT, projectSubagentReport } from './events.js';
import { SUBAGENT_TOOL_NAMES } from './tools.js';
import { runSubagentControl, SUBAGENT_CONTROL_METHODS } from './node/control.js';
import { EXPERT_CLI_COMMAND } from './node/cli.js';
import { childSessionIdOf } from './child.js';
import {
  SUBAGENT_COMMUNICATION_SERVICE,
  createCollaborationBroker,
  collaborationAgentExtension,
  collaborationToolExtension,
  COLLABORATION_CONTROL_METHODS,
  runCommunicationControl,
  type CollaborationBroker,
} from './node/communication/index.js';

export const SUBAGENT_BUILTIN_PLUGIN: KernelPluginDefinition<KernelPluginRegistry> = {
  manifest: {
    id: SUBAGENT_PLUGIN_ID,
    version: '0.0.1',
    entry: 'dist/plugin-entry.js',
    registers: {
      tools: [...SUBAGENT_TOOL_NAMES, 'agent_message'],
      events: [SUBAGENT_REPORT_EVENT],
      interceptors: [],
      experts: [],
      ui: ['dist/ui/bundle.js'],
      prompts: [{ id: 'topos_plugin_subagent.main', order: 66, when: SUBAGENT_PROMPT_FLAG }],
      commands: [],
      capabilities: ['subagent'],
      runtime: ['subagent.runtime'],
      control: [
        'workspace-scaffold',
        ...SUBAGENT_CONTROL_METHODS,
        ...COLLABORATION_CONTROL_METHODS,
      ],
      cli: ['expert'],
      diagnostics: ['subagent.statistics'],
      services: [SUBAGENT_COMMUNICATION_SERVICE],
    },
  },
  activate(registry) {
    registry.addControlMethod({
      name: 'workspace-scaffold',
      catalog: 'workspace-scaffold',
      run: subagentWorkspaceScaffold,
    });
    registry.addDiagnostic({
      id: 'subagent.statistics',
      collect: () => ({ label: '子代理' }),
      statistics: subagentStatistics,
    });
    registry.addCliCommand(EXPERT_CLI_COMMAND);
    registry.addScopedService({
      key: SUBAGENT_COMMUNICATION_SERVICE,
      scope: 'session',
      create: () => createCollaborationBroker(),
      dispose(value) {
        (value as CollaborationBroker).dispose();
      },
    });
    for (const name of COLLABORATION_CONTROL_METHODS) {
      registry.addControlMethod({
        name,
        run: (context, params) => runCommunicationControl(context, name, params),
      });
    }
    for (const name of SUBAGENT_CONTROL_METHODS) {
      const catalogs: Readonly<Record<string, string>> = {
        list: 'summons',
        'catalog-avatar': 'avatar',
      };
      const catalog = catalogs[name];
      registry.addControlMethod({
        name,
        ...(catalog === undefined ? {} : { catalog }),
        run: (context, params) => runSubagentControl(context, name, params),
      });
    }
    registry.addModelVisibleEvent(SUBAGENT_REPORT_EVENT, projectSubagentReport);
    registry.addCapability({
      id: 'subagent',
      label: '子代理',
      description: '委派隔离上下文的任务，并接收执行报告。',
      envKey: 'TOPOS_SUBAGENT',
      requires: ['work'],
      assetKinds: ['expert'],
      assetSelectionMethod: 'select',
      derivedSessions: [{ marker: childSessionIdOf('', ''), attribution: 'invocation' }],
    });
    registry.addPromptDirectory(subagentPromptDir());
    registerSubagentRuntime(registry);
  },
};

function registerSubagentRuntime(registry: KernelPluginRegistry): void {
  registry.addRuntimeContext({
    id: 'subagent.runtime',
    async contribute({ run, config, services }) {
      const assets = await services.assets?.();
      const source = assets?.experts ?? run.session.workspace.experts;
      const existing = config.extensions?.[SUBAGENT_CONFIG_KEY] as SubagentConfig | undefined;
      const subagent: SubagentConfig = {
        experts: source,
        definitions: expertDefinitionsOf(assets?.packages ?? []),
        lifecycleId: services.lifecycleId ?? run.runId,
        newId: randomUUID,
        maxTurns: config.maxTurns,
        ...existing,
      };
      const persona =
        assets?.selection?.kind === 'expert'
          ? assets.packages.find(
              (one) => one.manifest.id === assets.selection?.id && one.manifest.kind === 'agent',
            )?.roster.lead
          : undefined;
      if (assets?.selection?.kind === 'expert' && persona === undefined) {
        throw Object.assign(
          new Error(`未找到所选专家 ${assets.selection.id}。请刷新目录后重新选择。`),
          { code: 'SUMMON_NOT_FOUND' },
        );
      }
      const broker = await services.scope?.resolve<CollaborationBroker>(
        SUBAGENT_COMMUNICATION_SERVICE,
      );
      return {
        ...(persona === undefined ? {} : { expert: { definition: persona } }),
        extensions: { [SUBAGENT_CONFIG_KEY]: subagent },
        agentExtensions: [
          subagentAgentExtension(),
          ...(broker === undefined ? [] : [collaborationAgentExtension(broker)]),
        ],
        toolExtensions:
          broker === undefined
            ? []
            : [
                collaborationToolExtension({
                  workspace: run.session.workspace,
                  parentSessionId: run.session.sessionId,
                  broker,
                }),
              ],
        promptFlags: { [SUBAGENT_PROMPT_FLAG]: true },
        promptVars: subagentPromptVars((await subagent.experts.list()).length),
      };
    },
  });
}

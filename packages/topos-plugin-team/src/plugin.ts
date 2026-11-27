import {
  agentExtensionContribution,
  expertPackageProjectionContribution,
  promptContribution,
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';
import { WORK_EXECUTOR_SLOT } from '@topos/plugin-work';

import { TEAM_ADMIN_TOOL_NAMES } from './admin-tools.js';
import { AGENT_COLLABORATION_SURFACE } from './browser.js';
import { MEMBER_WAKEUP_EVENT, memberWakeupReplayEntry } from './events.js';
import {
  TEAM_ADMIN_PROMPT_FLAG,
  TEAM_MEMBER_PROMPT_FLAG,
  TEAM_PROMPT_FLAG,
  TEAM_SUBAGENT_PROMPT_FLAG,
  teamAgentExtension,
  teamPromptDir,
  teamToolExtension,
} from './runtime.js';
import { TEAM_TOOL_NAMES } from './tools.js';
import { createTeamPluginLifecycle } from './plugin-lifecycle.js';
import { createTeamWorkExecutorProvider } from './work-executor.js';
import { teamRunContribution } from './run-contribution.js';
import { AGENT_CONTROL_METHODS, agentControl } from './node/agent-control.js';
import {
  DEFINITION_REFERENCE_METHODS,
  definitionReferenceControl,
} from './node/definition-reference-control.js';
import { createDefinitionReferenceRuntime } from './node/definition-reference-runtime.js';
import {
  DEFINITION_SNAPSHOT_METHODS,
  definitionSnapshotControl,
} from './node/definition-snapshot-control.js';
import { TEAM_CONTROL_METHODS, teamControl } from './node/team-control.js';
import { TEAM_VIEW_METHODS, teamViewControl } from './node/team-views.js';
import { MEMBER_COLLAPSE_METHODS, memberCollapseControl } from './node/member-collapse.js';
import { packageMembersProjection, teamSummonProvider } from './node/summon-catalog.js';
import { MEMBER_RUNTIMES_SLOT } from './member-runtimes.js';
import { MEMBER_CARDS_SURFACE, TEAM_ACTIVITY_SURFACE } from './protocol/member-cards.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const lifecycle = createTeamPluginLifecycle();
    const references = createDefinitionReferenceRuntime();
    registrar.register('background-service', 'team.definition-references', references.background);
    registrar.register('diagnostic', 'team.definition-references', references.diagnostic);
    const snapshots = definitionSnapshotControl(references.instructions);
    for (const method of DEFINITION_SNAPSHOT_METHODS) {
      registrar.register('control', method, snapshots);
    }
    const tools = toolExtensionContribution(teamToolExtension());
    for (const toolId of [...TEAM_TOOL_NAMES, ...TEAM_ADMIN_TOOL_NAMES]) {
      registrar.register('tool', toolId, tools);
    }
    for (const promptId of [
      TEAM_PROMPT_FLAG,
      TEAM_MEMBER_PROMPT_FLAG,
      TEAM_ADMIN_PROMPT_FLAG,
      TEAM_SUBAGENT_PROMPT_FLAG,
    ]) {
      registrar.register(
        'prompt',
        promptId,
        promptContribution({ ...teamPromptDir(), flagNames: [promptId] }),
      );
    }
    // 模型投影已在写入时内联封存（`./events.ts`），这里只登记观察面的投影。
    registrar.register('event', MEMBER_WAKEUP_EVENT, { replayEntry: memberWakeupReplayEntry });
    registrar.register(
      'interceptor',
      'team-agent-extension',
      agentExtensionContribution(teamAgentExtension(lifecycle.membersFor)),
    );
    for (const method of AGENT_CONTROL_METHODS) {
      registrar.register('control', method, agentControl);
    }
    for (const method of DEFINITION_REFERENCE_METHODS) {
      registrar.register('control', method, definitionReferenceControl);
    }
    for (const method of TEAM_CONTROL_METHODS) {
      registrar.register('control', method, teamControl);
    }
    // 平台通用界面的只读视图：`@` 候选（design §23.22）。
    for (const method of TEAM_VIEW_METHODS) {
      registrar.register('control', method, teamViewControl);
    }
    for (const method of MEMBER_COLLAPSE_METHODS) {
      registrar.register('control', method, memberCollapseControl);
    }
    registrar.register('lifecycle', 'team-session', lifecycle.contribution);
    registrar.register('run', 'team-runtime', teamRunContribution());
    // 召唤目录（G4）：工作区写的 Agent 小队与自建 Agent；带名单的专家包由本插件补名单。
    registrar.register(
      'summon-provider',
      'workspace-roster',
      teamSummonProvider(references.instructions),
    );
    registrar.register(
      'expert-package-projection',
      'package-members',
      expertPackageProjectionContribution({ project: packageMembersProjection }),
    );
    // 成员运行时槽（G7）：外部运行方式的成员由向本槽贡献同一运行方式的插件执行。
    registrar.register(
      'provided-slot',
      MEMBER_RUNTIMES_SLOT,
      Object.freeze({ cardinality: 'many', scope: 'process' }),
    );
    registrar.register(
      'consumed-slot',
      WORK_EXECUTOR_SLOT,
      createTeamWorkExecutorProvider(lifecycle.membersFor),
    );
    // 成员卡（实时卡实例，design §23.22）：转录里连着的成员卡由本插件这一张界面成组画。
    registrar.register(
      'surface',
      MEMBER_CARDS_SURFACE,
      Object.freeze({ entry: 'dist/surface-app/member-cards.html' }),
    );
    // 团队活动分区（会话检视槽，硬切 C6-5）。
    registrar.register(
      'surface',
      TEAM_ACTIVITY_SURFACE,
      Object.freeze({ entry: 'dist/surface-app/team-activity.html' }),
    );
    registrar.register(
      'surface',
      AGENT_COLLABORATION_SURFACE.id,
      Object.freeze({
        definition: AGENT_COLLABORATION_SURFACE,
        entry: 'dist/surface-app/embedded.js',
        export: 'mountPluginSurface',
      }),
    );
  },
});

export default plugin;

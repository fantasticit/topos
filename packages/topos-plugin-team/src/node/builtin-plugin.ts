import { teamWorkspaceScaffold } from './scaffold.js';
import type { KernelPluginDefinition, KernelPluginRegistry } from '@topos/core';
import {
  TEAM_PLUGIN_ID,
  TEAM_PROMPT_FLAG,
  TEAM_ADMIN_PROMPT_FLAG,
  teamPromptDir,
} from '../runtime.js';
import { TEAM_TOOL_NAMES } from '../tools.js';
import { TEAM_ADMIN_TOOL_NAMES } from '../admin-tools.js';
import { MEMBER_WAKEUP_EVENT, projectMemberWakeup } from '../events.js';
import { TEAM_CONTROL_METHODS, runTeamControl } from './control.js';
import {
  TEAM_MEMBERS_SERVICE,
  createSessionMemberService,
  type SessionMemberService,
} from './session-members.js';
import { contributeTeamRuntime } from './runtime-contribution.js';
import {
  SUBAGENT_COMMUNICATION_SERVICE,
  type CollaborationBroker,
} from '@topos/plugin-subagent/node';
import { memberSessionIdOf } from '../member.js';

const CONTROL_CATALOGS: Readonly<Record<string, string>> = {
  list: 'summons',
  'catalog-avatar': 'avatar',
  'resolve-selection': 'asset-selection',
  'collaboration-participants': 'collaboration-participants',
};

export const TEAM_BUILTIN_PLUGIN: KernelPluginDefinition<KernelPluginRegistry> = {
  manifest: {
    id: TEAM_PLUGIN_ID,
    version: '0.0.1',
    entry: 'dist/plugin-entry.js',
    registers: {
      tools: [...TEAM_TOOL_NAMES, ...TEAM_ADMIN_TOOL_NAMES],
      events: [MEMBER_WAKEUP_EVENT],
      interceptors: [],
      experts: [],
      ui: ['dist/ui/bundle.js'],
      prompts: [
        { id: 'topos_plugin_team.admin', order: 64, when: TEAM_ADMIN_PROMPT_FLAG },
        { id: 'topos_plugin_team.main', order: 68, when: TEAM_PROMPT_FLAG },
      ],
      commands: [],
      capabilities: ['team'],
      control: ['workspace-scaffold', ...TEAM_CONTROL_METHODS],
      services: [TEAM_MEMBERS_SERVICE],
      runtime: ['team.runtime'],
    },
  },
  activate(registry) {
    registry.addControlMethod({
      name: 'workspace-scaffold',
      catalog: 'workspace-scaffold',
      run: teamWorkspaceScaffold,
    });
    registry.addCapability({
      id: 'team',
      label: '专家团队',
      description: '共享团队目标，按角色分工并汇总结论。',
      environment: [
        {
          key: 'TOPOS_TEAM',
          description: '指定团队名称；工作区无法读取该团队时明确报错，不退回单人会话。',
          notes: ['这是团队名称，不是布尔开关；仅在会话尚未选择团队时作为初始选择。'],
        },
      ],
      requires: ['work'],
      assetKinds: ['team'],
      assetSelectionMethod: 'select',
      derivedSessions: [
        { marker: memberSessionIdOf('', '', '').slice(0, -1), attribution: 'parent' },
      ],
    });
    registry.addModelVisibleEvent(MEMBER_WAKEUP_EVENT, projectMemberWakeup);
    registry.addPromptDirectory(teamPromptDir());
    for (const name of TEAM_CONTROL_METHODS) {
      registry.addControlMethod({
        name,
        ...(CONTROL_CATALOGS[name] === undefined ? {} : { catalog: CONTROL_CATALOGS[name] }),
        run: (context, params) => runTeamControl(context, name, params),
      });
    }
    registry.addScopedService({
      key: TEAM_MEMBERS_SERVICE,
      scope: 'session',
      dependencies: [SUBAGENT_COMMUNICATION_SERVICE],
      async create(context, services) {
        if (context.level !== 'session') {
          throw new Error('团队成员服务需要会话作用域。');
        }
        const service = createSessionMemberService(
          await services.resolve<CollaborationBroker>(SUBAGENT_COMMUNICATION_SERVICE),
        );
        services.onInterrupt?.((reason) => {
          service.pool.cancel(context.sessionId, reason);
        });
        return service;
      },
      async dispose(value) {
        await (value as SessionMemberService).dispose();
      },
    });
    registry.addRuntimeContext({ id: 'team.runtime', contribute: contributeTeamRuntime });
  },
};

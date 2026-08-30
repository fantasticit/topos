import type { PluginRuntimeContext, PluginRuntimePatch } from '@topos/core';
import {
  applyAssetSelection,
  AssetControlError,
  collaborationAgentExtension,
} from '@topos/plugin-subagent/node';
import {
  WORK_CONFIG_KEY,
  WORK_EXECUTORS_SERVICE,
  type WorkConfig,
  type WorkExecutionHandle,
} from '@topos/plugin-work';
import { assertTeamMembersExist } from '../parse.js';
import {
  TEAM_CONFIG_KEY,
  TEAM_ADMIN_CONFIG_KEY,
  teamAgentExtension,
  teamToolExtension,
  teamPromptFlags,
  teamPromptVarsOf,
  teamWorkContribution,
  type TeamRuntimeConfig,
} from '../runtime.js';
import { teamSourceFor } from './control-source.js';
import { teamSelectionOf } from './selection.js';
import { TEAM_MEMBERS_SERVICE, type SessionMemberService } from './session-members.js';
import { memberExecutorExtension } from './member-executor.js';

function observeCancellation(
  run: PluginRuntimeContext['run'],
  services: PluginRuntimeContext['services'],
  session: SessionMemberService,
): void {
  const cancelMembers = (): void => {
    session.pool.cancel(run.session.sessionId, '本次运行已中止。');
  };
  run.signal.addEventListener('abort', cancelMembers, { once: true });
  services.onDispose?.(() => run.signal.removeEventListener('abort', cancelMembers));
  if (run.signal.aborted) {
    cancelMembers();
  }
}

export async function contributeTeamRuntime({
  run,
  config,
  services,
}: PluginRuntimeContext): Promise<PluginRuntimePatch> {
  const workspace = run.session.workspace;
  const assets = await services.assets?.();
  const teams = teamSourceFor(workspace, assets?.packages ?? []);
  const experts = assets?.experts ?? workspace.experts;
  const environment = services.configuration?.('environment') ?? {};
  const selection =
    assets?.selection ??
    (await teamSelectionOf(workspace, run.session.sessionId, {
      TOPOS_TEAM: typeof environment.TOPOS_TEAM === 'string' ? environment.TOPOS_TEAM : undefined,
    }));
  const selected = selection?.kind === 'team' ? await teams.load(selection.id) : null;
  if (selection?.kind === 'team' && selected === null) {
    throw new AssetControlError(
      'TEAM_NOT_FOUND',
      `没有名为 ${selection.id} 的团队。请刷新目录后重新选择。`,
    );
  }
  const session = await services.scope?.resolve<SessionMemberService>(TEAM_MEMBERS_SERVICE);
  const handle = await services.scope?.resolve<WorkExecutionHandle>(WORK_EXECUTORS_SERVICE);
  if (session === undefined || handle === undefined) {
    throw new Error('团队插件需要会话成员与工作项执行服务。');
  }
  session.configureAssets(assets?.packages ?? [], {
    TOPOS_TEAM: typeof environment.TOPOS_TEAM === 'string' ? environment.TOPOS_TEAM : undefined,
  });
  if (selected !== null) {
    assertTeamMembersExist(selected, await experts.list());
  }
  const existing = config.extensions?.[TEAM_CONFIG_KEY] as TeamRuntimeConfig | undefined;
  const team =
    existing ??
    (selected === null
      ? undefined
      : {
          actor: { team: selected.name, role: 'leader' as const },
          config: selected,
          experts,
          members: session.pool,
        });
  observeCancellation(run, services, session);
  const extensions: Record<string, unknown> = {
    [TEAM_ADMIN_CONFIG_KEY]: {
      teams,
      select: async (name: string) => {
        await applyAssetSelection(workspace, run.session.sessionId, {
          kind: 'team',
          id: name,
          provider: '@topos/plugin-team',
        });
      },
    },
  };
  if (team !== undefined) {
    extensions[TEAM_CONFIG_KEY] = team;
    const work = config.extensions?.[WORK_CONFIG_KEY] as WorkConfig | undefined;
    const contribution = teamWorkContribution(team);
    extensions[WORK_CONFIG_KEY] = {
      ...work,
      assignees: [...(work?.assignees ?? []), ...contribution.assignees],
      gate: contribution.gate,
    };
  }
  const persona = assets?.packages.find(
    (one) => one.manifest.id === selection?.id && one.manifest.kind === 'team',
  )?.roster.lead;
  return {
    extensions,
    ...(persona === undefined ? {} : { expert: { definition: persona } }),
    toolExtensions: [teamToolExtension()],
    agentExtensions: [
      memberExecutorExtension(handle, session),
      teamAgentExtension(),
      ...(session.broker === undefined ? [] : [collaborationAgentExtension(session.broker)]),
    ],
    promptFlags: teamPromptFlags({ extensions }),
    promptVars: teamPromptVarsOf({ extensions }),
  };
}

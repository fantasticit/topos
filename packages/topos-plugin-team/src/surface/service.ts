import type { DefinitionReferences } from '../definition-reference.js';
import { forgetWorkspaceAvatars } from '@topos/ui/agent.js';
import type { AgentProfile } from '../agent-profile.js';
import type { CollaborationService, TeamDraft } from './model.js';

interface ControlPort {
  call(method: string, params: Record<string, unknown>): Promise<unknown>;
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function profilesOf(value: unknown): readonly AgentProfile[] {
  const profiles = recordOf(value).profiles;
  return Array.isArray(profiles) ? (profiles as AgentProfile[]) : [];
}

export function createCollaborationService(bridge: ControlPort | undefined): CollaborationService {
  const call = async (method: string, params: Record<string, unknown>): Promise<unknown> => {
    if (bridge === undefined) {
      throw new Error('尚未连接到后台服务，暂时无法管理 Agent。');
    }
    return bridge.call(method, params);
  };
  return {
    async readReferences(workspaceId, definitionId) {
      return (await call('team.references.read', {
        workspaceId,
        definitionId,
      })) as DefinitionReferences;
    },
    async removeReference(workspaceId, definitionId, referenceId, expectedRevision) {
      const result = recordOf(
        await call('team.references.remove', {
          workspaceId,
          definitionId,
          referenceId,
          expectedRevision,
        }),
      );
      return result.document as DefinitionReferences;
    },
    async listAgents(workspaceId) {
      return profilesOf(await call('team.agents.list', { workspaceId }));
    },
    async saveAgent(workspaceId, profile, avatar) {
      await call('team.agents.save', {
        workspaceId,
        profile,
        ...(avatar === undefined ? {} : { avatar }),
      });
      forgetWorkspaceAvatars(workspaceId);
    },
    async removeAgent(workspaceId, id) {
      await call('team.agents.remove', { workspaceId, id });
    },
    async probeRemote(workspaceId, agentCardUrl, bearerTokenEnv) {
      return recordOf(
        await call('team.agents.probe', {
          workspaceId,
          agentCardUrl,
          ...(bearerTokenEnv === undefined ? {} : { bearerTokenEnv }),
        }),
      ) as unknown as Awaited<ReturnType<CollaborationService['probeRemote']>>;
    },
    async saveTeam(workspaceId, draft: TeamDraft, avatar) {
      await call('team.save', {
        workspaceId,
        config: draft,
        ...(avatar === undefined ? {} : { avatar }),
      });
      forgetWorkspaceAvatars(workspaceId);
    },
    async readTeam(workspaceId, name) {
      const config = recordOf(await call('team.read', { workspaceId, name })).config;
      if (typeof config !== 'object' || config === null) {
        throw new Error(`无法读取 Agent 小队 ${name} 的配置。请刷新目录后重试。`);
      }
      return config as TeamDraft;
    },
    async removeTeam(workspaceId, name) {
      await call('team.remove', { workspaceId, id: name });
    },
  };
}

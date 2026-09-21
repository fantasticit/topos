import { forgetWorkspaceAvatars } from '@topos/ui/features/skill-catalog/model/summon-catalog.js';
import type { HostBridge } from '@topos/ui/rpc.js';

import type { AgentProfile } from '../agent-profile.js';
import type { AvatarUpload, CollaborationService, TeamDraft } from './model.js';

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function profilesOf(value: unknown): readonly AgentProfile[] {
  const profiles = recordOf(value).profiles;
  return Array.isArray(profiles) ? (profiles as AgentProfile[]) : [];
}

export function createCollaborationService(bridge: HostBridge | undefined): CollaborationService {
  const call = async (method: string, params: Record<string, unknown>): Promise<unknown> => {
    if (bridge === undefined) {
      throw new Error('尚未连接到后台服务，暂时无法管理 Agent。');
    }
    return bridge.call(method, params);
  };
  return {
    async listAgents(workspaceId) {
      return profilesOf(await call('agent.list', { workspaceId }));
    },
    async saveAgent(workspaceId, profile) {
      await call('agent.save', { workspaceId, profile });
    },
    async removeAgent(workspaceId, id) {
      await call('agent.remove', { workspaceId, id });
    },
    async probeRemote(workspaceId, agentCardUrl, bearerTokenEnv) {
      return recordOf(
        await call('agent.remote.probe', {
          workspaceId,
          agentCardUrl,
          ...(bearerTokenEnv === undefined ? {} : { bearerTokenEnv }),
        }),
      ) as unknown as Awaited<ReturnType<CollaborationService['probeRemote']>>;
    },
    async saveTeam(workspaceId, draft: TeamDraft) {
      await call('team.save', { workspaceId, config: draft });
    },
    async readTeam(workspaceId, name) {
      const config = recordOf(await call('team.read', { workspaceId, name })).config;
      if (typeof config !== 'object' || config === null) {
        throw new Error(`无法读取 Agent 小队 ${name} 的配置。请刷新目录后重试。`);
      }
      return config as TeamDraft;
    },
    /*
     * **回的是宿主算出来的那条路径，不在这里拼。** 后缀由宿主按 media type 定
     * （`avatar-upload.ts`），界面自己拼一个 `.png` 会在用户传 webp 时指向一张不存在的图。
     */
    async uploadAgentAvatar(workspaceId, id, file: AvatarUpload) {
      const saved = recordOf(await call('agent.avatar', { workspaceId, id, ...file })).avatar;
      /*
       * **覆盖一张同格式的图，路径一个字都不变**——取图那一层的缓存键是 `<id>/<path>`，
       * 键不变就直接回旧的 data URL。不丢掉它，表单里换好了、目录卡上还是旧的，
       * 同一位 Agent 同一时刻两张脸。
       */
      forgetWorkspaceAvatars(workspaceId);
      return typeof saved === 'string' ? saved : '';
    },
    async uploadTeamAvatar(workspaceId, name, file: AvatarUpload) {
      const saved = recordOf(await call('team.avatar', { workspaceId, name, ...file })).avatar;
      forgetWorkspaceAvatars(workspaceId);
      return typeof saved === 'string' ? saved : '';
    },
    async removeTeam(workspaceId, name) {
      await call('summon.remove', { workspaceId, kind: 'team', id: name });
    },
  };
}

import { PROVIDER_CAPABILITIES } from './provider-capabilities.js';
import { readExternalConfig } from './config.js';
import type { AgentProfile } from './ports.js';
import type { ExternalManager } from './task-manager.js';
import type { ExternalTask } from './task-types.js';

export function participantAuthorized(
  tasks: readonly ExternalTask[],
  source: ExternalTask,
  profile: AgentProfile | undefined,
) {
  return (
    profile !== undefined &&
    tasks.some(
      (candidate) =>
        candidate.profile.id === profile.id &&
        JSON.stringify([
          candidate.profile.provider,
          candidate.profile.command,
          candidate.profile.model,
          candidate.profile.effort,
        ]) === JSON.stringify([profile.provider, profile.command, profile.model, profile.effort]) &&
        candidate.directory.project === source.directory.project &&
        candidate.origin !== 'member' &&
        candidate.delivery === 'conversation' &&
        candidate.turns?.some((turn) => turn.status === 'completed'),
    )
  );
}

export async function conversationParticipants(manager: ExternalManager, task: ExternalTask) {
  const tasks = await manager.repository.list(task.ownerSessionId, task.workspaceId);
  const { profiles } = await readExternalConfig(manager.options.docs);
  return {
    current: task.profile.id,
    participants: profiles.map((profile) => ({
      id: profile.id,
      name: profile.name,
      provider: profile.provider,
      canReceive: profile.enabled,
      authorization: participantAuthorized(tasks, task, profile)
        ? 'authorized'
        : 'approval-required',
      canInitiateHandoff: PROVIDER_CAPABILITIES[profile.provider].messageBridge,
    })),
  };
}

import { artifactLibraryFor, artifactSupersededEvent } from '@topos/plugin-artifact';
import type { SessionContext } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';
import type { ExternalTask } from '@topos/plugin-external-agent';

export async function restoreExternalFileVersions(
  task: ExternalTask,
  openSession: (workspace: string, session: string) => Promise<SessionContext>,
  emit: (task: ExternalTask, events: readonly AgentEvent[]) => Promise<void>,
) {
  const owner = await openSession(task.workspaceId, task.ownerSessionId);
  const logged = await owner.log.records();
  const known = new Set(
    logged.flatMap(({ value }) => {
      if (value.type !== 'extension' || value.extType !== 'topos.external-agent.frame') {
        return [];
      }
      const event = value.payload.event as AgentEvent;
      return event?.type === 'artifact.superseded' ? [`${event.id}:${event.by}`] : [];
    }),
  );
  const entries = await artifactLibraryFor(owner.workspace).search({
    sessionId: task.ownerSessionId,
    includeHistory: true,
  });
  const events = entries.flatMap(({ artifact }) => {
    const previous = artifact.supersedes;
    return artifact.origin.tool === 'external_agent' &&
      previous &&
      !known.has(`${previous}:${artifact.id}`)
      ? [artifactSupersededEvent(previous, artifact.id)]
      : [];
  });
  await emit(task, events);
}

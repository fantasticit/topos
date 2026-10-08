import type { SessionContext } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';

import type { ExternalFileLibrary } from './file-library.js';
import type { ExternalTask } from './task-types.js';
import { externalPresentedFrames } from './session-events.js';

/**
 * 恢复期补齐版本链：资料库里本插件产出过、而这条会话日志里还没记过的取代帧。
 * 哪些边算「记过」由资料库插件按它自己的帧判断，本插件只把日志里记过的帧原样交过去。
 */
export async function restoreExternalFileVersions(
  task: ExternalTask,
  openSession: (workspace: string, session: string) => Promise<SessionContext>,
  record: (task: ExternalTask, events: readonly AgentEvent[]) => Promise<void>,
  files: ExternalFileLibrary,
): Promise<void> {
  const owner = await openSession(task.workspaceId, task.ownerSessionId);
  const recorded = externalPresentedFrames(await owner.log.records()).map(({ event }) => event);
  const frames = await files.restoreVersions({
    workspaceId: task.workspaceId,
    sessionId: task.ownerSessionId,
    recorded,
  });
  await record(task, frames);
}

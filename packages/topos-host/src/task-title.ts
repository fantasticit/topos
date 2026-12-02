import { automaticTitle } from './auxiliary/calls.js';
import type { ToposHost } from './host.js';
import type { TaskRef } from './task-metadata.js';
import { readTaskMetadata } from './task-metadata.js';
import { firstUserTextOf } from './session-logs.js';
import { withPluginSessionPresentation } from './plugin-session-presentation.js';

/** 所有清单共用：用户命名优先，正文保持原样。 */
export async function readTaskTitle(host: ToposHost, ref: TaskRef, presentedTitle?: string | null) {
  const workspace = await host.workspaceOf(ref.workspaceId);
  const metadata = await readTaskMetadata(workspace, ref.sessionId);
  if (metadata !== undefined) {
    return metadata.title;
  }
  const presentation =
    presentedTitle === undefined
      ? (await withPluginSessionPresentation(host, { ...ref, phase: 'idle' })).presentation?.title
      : presentedTitle;
  return (
    presentation ??
    (await automaticTitle(host, ref)) ??
    (await firstUserTextOf(host, ref.workspaceId, ref.sessionId))
  );
}

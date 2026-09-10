import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { artifactLibraryFor, artifactPublishedEvent } from '@topos/plugin-artifact';
import type { AgentEvent } from '@topos/core/protocol';
import type { SessionContext } from '@topos/core';
import type { ExternalTask } from '@topos/plugin-external-agent';
import { ExternalFileOutOfScopeError, ExternalFileTooLargeError } from './external-file-notice.js';
import {
  claimNameOf,
  claimableFile,
  externalFileScopeOf,
  type ExternalFileProvenance,
} from './external-file-scope.js';

const PREVIEW_LIMIT_MIB = 16;
const PREVIEW_LIMIT = PREVIEW_LIMIT_MIB * 1024 * 1024;

/**
 * 文件事实来自 Provider，读取前再次核对真实落点；不会写回原检出目录。
 *
 * **认领范围是"这次任务被授权够得着的目录"，不是单个执行目录**——判据与理由全在
 * `external-file-scope.ts`，为什么必须这样改在
 * `openspec/changes/topos-external-agent/diagnosis-file-echo.md`。
 *
 * `provenance` **缺省最严**（`mention`）：模型正文里提到的路径永远只在授权目录内认领。
 */
export async function publishExternalFile(
  owner: SessionContext,
  task: ExternalTask,
  instructionId: string,
  file: string,
  provenance: ExternalFileProvenance = 'mention',
): Promise<{ source: string; id: string; event: AgentEvent; supersedes?: string } | undefined> {
  const scope = await externalFileScopeOf(task);
  const target = await realpath(path.resolve(scope.base, file));
  if (!claimableFile(scope, target, provenance)) {
    throw new ExternalFileOutOfScopeError(target);
  }
  const relative = claimNameOf(scope, target);
  const info = await stat(target);
  if (!info.isFile()) {
    return undefined;
  }
  if (info.size > PREVIEW_LIMIT) {
    throw new ExternalFileTooLargeError(target, PREVIEW_LIMIT_MIB);
  }
  const content = await readFile(target);
  if (content.length > PREVIEW_LIMIT) {
    throw new ExternalFileTooLargeError(target, PREVIEW_LIMIT_MIB);
  }
  const library = artifactLibraryFor(owner.workspace);
  const previous = (await library.search({ sessionId: task.ownerSessionId })).find(
    (entry) => entry.artifact.origin.sourcePath === target && entry.status !== 'cleaned',
  );
  if (
    previous &&
    previous.artifact.origin.runId === instructionId &&
    previous.artifact.bytes === content.length
  ) {
    const stored = await owner.workspace.process.blobs.get(previous.artifact.locator);
    if (Buffer.from(stored).equals(content)) {
      return {
        source: target,
        id: previous.artifact.id,
        event: artifactPublishedEvent(previous.artifact),
        ...(previous.artifact.supersedes ? { supersedes: previous.artifact.supersedes } : {}),
      };
    }
  }
  const artifact = await library.publish({
    name: relative,
    content,
    origin: {
      sessionId: task.ownerSessionId,
      runId: instructionId,
      via: 'publish',
      sourcePath: target,
      tool: 'external_agent',
      ...(task.current?.workId ? { workItemId: task.current.workId } : {}),
    },
    ...(previous ? { supersedes: previous.artifact.id } : {}),
  });
  return {
    source: target,
    id: artifact.id,
    event: artifactPublishedEvent(artifact),
    ...(artifact.supersedes ? { supersedes: artifact.supersedes } : {}),
  };
}

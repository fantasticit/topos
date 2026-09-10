import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { artifactLibraryFor, artifactPublishedEvent } from '@topos/plugin-artifact';
import type { AgentEvent } from '@topos/core/protocol';
import type { SessionContext } from '@topos/core';
import type { ExternalTask } from '@topos/plugin-external-agent';

/** 文件事实来自 Provider，读取前再次核对真实落点；不会写回原检出目录。 */
export async function publishExternalFile(
  owner: SessionContext,
  task: ExternalTask,
  instructionId: string,
  file: string,
): Promise<{ source: string; id: string; event: AgentEvent; supersedes?: string } | undefined> {
  const root = await realpath(task.directory.cwd);
  const target = await realpath(path.resolve(root, file));
  const relative = path.relative(root, target);
  if (
    !relative ||
    relative.startsWith(`..${path.sep}`) ||
    relative === '..' ||
    path.isAbsolute(relative)
  ) {
    throw new Error('外部执行引用的文件不在本次任务目录中。');
  }
  const info = await stat(target);
  if (!info.isFile()) {
    return undefined;
  }
  if (info.size > 16 * 1024 * 1024) {
    throw new Error('文件超过 16 MB，尚未生成预览快照，请从执行目录查看。');
  }
  const content = await readFile(target);
  if (content.length > 16 * 1024 * 1024) {
    throw new Error('文件读取期间超过预览大小限制。');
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
    name: relative.split(path.sep).join('/'),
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

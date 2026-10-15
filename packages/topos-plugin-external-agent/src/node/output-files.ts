import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { AgentEvent } from '@topos/core/protocol';
import type { SessionContext } from '@topos/core';
import type { ExternalFileLibrary } from '../file-library.js';
import type { ExternalTask } from '../task-types.js';
import { ExternalFileOutOfScopeError, ExternalFileTooLargeError } from './file-notice.js';
import {
  claimNameOf,
  claimableFile,
  externalFileScopeOf,
  type ExternalFileProvenance,
} from './file-scope.js';

const PREVIEW_LIMIT_MIB = 16;
const PREVIEW_LIMIT = PREVIEW_LIMIT_MIB * 1024 * 1024;

/**
 * 文件事实来自 Provider，读取前再次核对真实落点；不会写回原检出目录。
 *
 * **认领范围是"这次任务被授权够得着的目录"，不是单个执行目录**——判据与理由全在
 * `file-scope.ts`，为什么必须这样改在
 * `openspec/changes/topos-external-agent/diagnosis-file-echo.md`。
 *
 * `provenance` 由调用方显式给出（展示层缺省最严的 `mention`）：模型正文里提到的路径
 * 永远只在授权目录内认领。
 *
 * **入库不在这里**：认领过的字节交给插件交来的入库端口（经插件间调用到资料库插件），
 * 同源去重与版本链由对方负责；资料库插件缺席时以可识别的不可用错误失败。
 */
export async function publishExternalFile(
  owner: SessionContext,
  task: ExternalTask,
  instructionId: string,
  file: string,
  provenance: ExternalFileProvenance,
  files: ExternalFileLibrary,
): Promise<
  { source: string; id: string; frames: readonly AgentEvent[]; supersedes?: string } | undefined
> {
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
  // 同源去重与版本链归资料库插件：本插件只交出认领过的字节。
  const published = await files.publish({
    workspaceId: owner.workspace.workspaceId,
    sessionId: task.ownerSessionId,
    runId: instructionId,
    name: relative,
    sourcePath: target,
    content,
    ...(task.current?.workId ? { workItemId: task.current.workId } : {}),
  });
  return {
    source: target,
    id: published.id,
    frames: published.frames,
    ...(published.supersedes === undefined ? {} : { supersedes: published.supersedes }),
  };
}

import { sessionFilesOf } from '@/features/conversation/model/session-files.js';
import { isReferenceableId, type WorkspaceFileRow } from '@/features/workspaces/model/index.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import type { ComposerFile } from '@/shared/lib/file-picker.js';

export function composerFilesOf(input: {
  readonly workspaceFiles: readonly WorkspaceFileRow[];
  readonly library: readonly LibraryRow[];
  readonly sessionId: string | null;
}): readonly ComposerFile[] {
  // **这一行故意不过会话那道门**，理由见文件头。
  const workspace: ComposerFile[] = input.workspaceFiles
    // 引用不了的不摆出来——摆了就是邀请用户点一条会指向别处的路径（见上）。
    .filter((row) => isReferenceableId(row.path))
    .map((row) => ({
      id: row.path,
      name: row.name,
      origin: 'workspace',
    }));
  const session: ComposerFile[] = sessionFilesOf(input.library, input.sessionId).map((item) => ({
    id: item.id,
    name: item.name,
    origin: 'session',
  }));
  return [...workspace, ...session];
}

/** 工作区清单里因 mention 文法限制而不能进入输入框的文件数。 */
export function unreferenceableComposerFileCount(
  workspaceFiles: readonly WorkspaceFileRow[],
): number {
  return workspaceFiles.filter((row) => !isReferenceableId(row.path)).length;
}

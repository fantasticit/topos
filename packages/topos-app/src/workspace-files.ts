/**
 * **`@` 的候选是两类东西合起来的一张表，这里是那次合并。**
 *
 * 一类是**本会话产物**（模型的产出，来自资料库，按会话过滤）；另一类是**工作区文件**
 * （用户放进 `<工作区根>/uploads/` 的输入，来自 `workspace.files`）。
 *
 * ## 会话过滤只作用于产物那一类
 *
 * 这条区别就是这次缺陷的一半。工作区文件不属于任何一次会话——它是用户给模型的输入，
 * 在第一条会话开始之前就可能已经躺在那里了。把它也过一遍 `sessionFilesOf` 那道门，
 * 结果不是"少几行"，是**整类消失**：它们没有 `sessionId`，任何按会话的比较都留不下
 * 任何一行，而起始页上（还没有当前会话）连产物那一类也是空的。用户看到的就是
 * 「我明明放进去了，`@` 却挑不到」。
 *
 * ## 工作区文件排在前面
 *
 * 它的顺序由宿主定（最近改过的在最前，见 `topos-host/src/workspace-files.ts`），
 * 而"刚放进去的那一份"正是用户此刻要挑的那一份。
 *
 * ## 标识是**工作区相对路径**
 *
 * 与上传那条路造出来的芯片逐字一致（`attachments.ts` 的 `uploadAsMention` 用的就是
 * 宿主回的 `saved.path`），于是模型那一侧一个字都不用改：它拿到的仍然是
 * `@file{uploads/…|…}` 这一种指向。
 */
import type { ComposerFile } from './file-picker.js';
import type { LibraryRow } from './live-state.js';
import { sessionFilesOf } from './session-files.js';

/** 一份用户文件在线上的形状（宿主 `workspace.files` 的一行）。 */
export interface WorkspaceFileRow {
  /** 工作区相对路径，例如 `uploads/报告.md`。**这就是 mention 的标识。** */
  readonly path: string;
  readonly name: string;
  readonly bytes: number;
  readonly modifiedAt: number;
}

export interface WorkspaceFileListing {
  readonly files: readonly WorkspaceFileRow[];
  /** 还有更多没列出来。**界面必须说出口**，不许当成完整清单画。 */
  readonly truncated: boolean;
}

export const NO_WORKSPACE_FILES: WorkspaceFileListing = { files: [], truncated: false };

export function composerFilesOf(input: {
  readonly workspaceFiles: readonly WorkspaceFileRow[];
  readonly library: readonly LibraryRow[];
  readonly sessionId: string | null;
}): readonly ComposerFile[] {
  // **这一行故意不过会话那道门**，理由见文件头。
  const workspace: ComposerFile[] = input.workspaceFiles.map((row) => ({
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

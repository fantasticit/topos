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

/**
 * 一份用户文件在界面这一侧的形状。
 *
 * **只留 mention 用得上的那两格。** 线上那份应答还带着 `bytes` 与 `modifiedAt`，
 * 但排序在宿主就做完了（最近改过的在前），而选择器一行只画名字与路径——解析下来
 * 没有任何一处读的字段，就是下一个人以为"有人在用"的那种账。要用它的那天再解析。
 */
export interface WorkspaceFileRow {
  /** 工作区相对路径，例如 `uploads/报告.md`。**这就是 mention 的标识。** */
  readonly path: string;
  readonly name: string;
}

export interface WorkspaceFileListing {
  readonly files: readonly WorkspaceFileRow[];
  /** 还有更多没列出来。**界面必须说出口**，不许当成完整清单画。 */
  readonly truncated: boolean;
}

export const NO_WORKSPACE_FILES: WorkspaceFileListing = { files: [], truncated: false };

/**
 * 这条路径**引用得了吗**。
 *
 * mention 的文法是 `@file{标识|名字}`，而 `serializeMention` 会把标识里的
 * `{` `}` `|` 剥掉（`mention.ts` 的 `sanitizeMentionPart`）——那不是转义，是删字符。
 * 于是一份叫 `设计稿{终版}.png` 的文件，选择器上看着正常，**提交给模型的却是
 * `uploads/设计稿终版.png`**：一条盘上并不存在的路径。模型照它去读，拿到 ENOENT，
 * 而用户看到的现象与他这次报的缺陷是同一句话——「我明明放进去了」。
 *
 * **这一关只对工作区文件把**：产物那一类的标识是宿主生成的短标识，里面不会有这三个
 * 字符；被剥掉的只是它的显示名，那是纯装饰。
 *
 * **这一关只挡用户手动放进来的那些，而那正是它该管的范围。** 上传那条路由宿主自己保证
 * 产不出这种名字（`topos-host/src/uploads.ts` 的 `uploadNameOf` 把这三个字符连同其余危险
 * 字符一起换成 `_`）。
 *
 * 那张替换表**从前不含花括号**：回形针传一份 `设计稿{终版}.png` 会原样落盘，进消息却成了
 * `uploads/设计稿终版.png`。**而那个名字不是用户起的，是应用留下来的**——这时再叫他
 * 「重命名后重试」，是把应用自己的账记到他头上。两处一起补才闭合：上游不再产出这种名字，
 * 下游挡住手动放进来的。
 */
export function isReferenceableId(id: string): boolean {
  return !/[{}|]/u.test(id);
}

/** 名字带那三个字符、因而挑不了的有几份。**界面要把这件事说出口**，不许默默少几行。 */
export function unreferenceableCount(rows: readonly WorkspaceFileRow[]): number {
  return rows.filter((row) => !isReferenceableId(row.path)).length;
}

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

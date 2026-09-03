/**
 * **「用户放进这个工作区的那些文件」**——`<工作区根>/uploads/` 的一次列举。
 *
 * ## 为什么这一条必须存在
 *
 * 输入框里 `@` 的候选此前只有一个来源：**产物记录**（`library-rpc.ts` 把
 * `artifact.origin.sessionId` 一路送到界面，界面再按当前会话过滤）。而 `uploads/`
 * 这个目录**只被写、从来没被读过**——`uploads.ts` 的 `saveUploadTo` 只做 `mkdir` +
 * `writeFile`，不登记任何产物。两个后果：用户在文件管理器里放进去的文件挑不到，
 * **通过界面上传的同样挑不到**（那条路只是当场往输入框插了个芯片，事后再想 `@` 它
 * 一样没有）。
 *
 * ## 为什么不是「上传时登记一件产物」
 *
 * 产物是**模型的产出**，`uploads/` 是**用户给模型的输入**——这个区别在
 * `skill-install-rpc.ts` 的「为什么不复用 `workspace.upload`」那一段里已经表述过。
 * 把输入登记成产出语义上不对，而且**修不好手动放文件那一半**：那些字节压根没经过
 * 上传路径，没有任何一处会为它们写记录。所以这是**第二类候选**。
 *
 * ## 三条判断，逐条写在这里
 *
 * - **目录不存在 = 空表，不是失败。** 没上传过任何东西的工作区就是这一档，而
 *   「这里还没有文件」与「目录没建过」对用户是同一件事。反过来，**真读不出来时抛**：
 *   吞成空表的话，一次权限错误会被界面画成一片正常的空白，用户没有任何办法分辨
 *   「我明明放进去了」和「这个功能坏了」。**这条纪律在两层各守一次**——列目录那一层
 *   （{@link readTopDir} / {@link readNestedDir}）与问单份文件那一层（`rowOf`）；只守住
 *   一层的后果是 `chmod 400 uploads` 照样得到一份干净的成功空表。**列目录那一层还分
 *   顶层与嵌套两档**，容忍的错误码不同，理由写在那两个函数上。
 * - **递归子目录。** 用户往这里丢的可能是一整个文件夹；不递归的结果正是这个缺陷的
 *   同一种形态（放进去了、挑不到）。**符号链接一律不列**——买到的是「不重复列举、
 *   不让遍历把工作区外的东西拉进来」，**不是安全**（`Read` 那一侧本来就不设边界，
 *   全文在 {@link entryKindOf}）。判类型的全部讲究（含 `d_type` 不可用的文件系统、
 *   目录环真正的收敛方式，以及为什么回退只能用 `lstat`）也都在那里。
 * - **按修改时间倒序、截断到 {@link UPLOADS_LIST_LIMIT} 并把截断说出来。** 用户刚放
 *   进去的那一份就是他要挑的那一份，所以排序先于截断——反过来（先截断再排序）会把
 *   最新的那个恰好截掉，而那正是这次要修的场景。
 *
 * **已知代价**：遍历不设上界，于是一个塞了十万个文件的 `uploads/` 会在每次打开选择器
 * 时付一次全量 `lstat`。设上界的代价是「排序不再总是正确」，两害相权取此。量过的那几档
 * （APFS）：100 份 2.2ms、500 份 12.3ms、5000 份 115ms——最后这档已经触发截断，只回 500 行。
 */
import { lstat, readdir } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import path from 'node:path';

import { DEFAULT_UPLOADS_DIRNAME } from '@topos/core/protocol';

import type { ToposHost } from './host.js';

/**
 * 一次最多回多少行。
 *
 * 500 是按「选择器上一屏一屏翻得动、且客户端过滤仍有意义」取的。超出时**不静默丢**，
 * 而是把 `truncated` 抬起来交给界面说出口（`rules/user-facing-copy.md`：不许悄悄
 * 截断后假装完整）。
 */
export const UPLOADS_LIST_LIMIT = 500;

/** 一份用户文件在线上的形状。`path` 是**工作区相对路径**，直接进消息里的 mention。 */
export interface WorkspaceFileRow {
  readonly path: string;
  readonly name: string;
  readonly bytes: number;
  readonly modifiedAt: number;
}

export interface WorkspaceFileListing {
  readonly files: readonly WorkspaceFileRow[];
  /** 还有更多没列出来。**界面必须说出来**，不许当成完整清单画。 */
  readonly truncated: boolean;
}

export async function listWorkspaceFiles(workspaceRoot: string): Promise<WorkspaceFileListing> {
  const dir = path.join(workspaceRoot, DEFAULT_UPLOADS_DIRNAME);
  const entries = await readTopDir(dir);
  if (entries === undefined) {
    return { files: [], truncated: false };
  }
  const collected: WorkspaceFileRow[] = [];
  await walk(dir, DEFAULT_UPLOADS_DIRNAME, entries, collected);
  collected.sort(byRecency);
  return {
    files: collected.slice(0, UPLOADS_LIST_LIMIT),
    truncated: collected.length > UPLOADS_LIST_LIMIT,
  };
}

/**
 * 控制面那一档：按工作区标识找到根，再列举。
 *
 * 与 `saveUploadFor` 同一个形状与同一条理由——写成自由函数是因为 `ToposHost` 顶着
 * 单文件行数上限，而「用户文件在哪」本来就属于本模块。
 */
export async function listWorkspaceFilesFor(
  host: Pick<ToposHost, 'workspaceOf'>,
  workspaceId: string,
): Promise<WorkspaceFileListing> {
  const workspace = await host.workspaceOf(workspaceId);
  return listWorkspaceFiles(workspace.scope.root);
}

/**
 * 读**顶层**那个 `uploads/`。**`undefined` 只表示一件事：这个目录从没建过。**
 *
 * 这一层的容忍度**必须比嵌套那一层窄**：顶层 `ENOTDIR` 意味着 `uploads` 这个名字被一份
 * 文件占着——那是「读不出来」，必须抛（`listWorkspaceFiles` 那条用例正靠它）。同一个码
 * 在嵌套那一层却是「它已经不在了」，见 {@link readNestedDir}。
 *
 * 两档塌成一个的后果写在文件头上：一次权限错误会被画成一片正常的空白。
 */
async function readTopDir(dir: string): Promise<Dirent[] | undefined> {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

/**
 * 读一个**子目录**。`undefined` 表示「走到这儿它已经不在了」。
 *
 * 比顶层多吞 `ENOTDIR` 与 `ESTALE` 两个，因为在这一层它们都是**竞态的正常结果**而不是
 * 故障：用户正在整理 `uploads/`，把 `照片/` 删掉换成一份同名文件（`ENOTDIR`），或者
 * 工作区在网络盘上、另一台机器删掉了那个目录（`ESTALE`）——两下都恰好落在父层
 * `readdir` 与这次递归之间。抛上去的后果不是少一个目录，是**整份列举失败**——另外
 * 几百份读得动的文件一份也列不出来。
 *
 * **顶层遇到这两个码仍然要抛**，因为那时说的是另一件事：`uploads/` 自己不是目录、或者
 * 它的句柄整个失效了，此时「这个工作区里没有文件」是一句假话，而界面据此画的空态会让
 * 用户以为自己没放进去过东西。两层容忍度不同不是疏忽，是这两句话不一样。
 *
 * 判据与 `rowOf` 共用同一个 {@link missingEntry}：同一条路径上的两次系统调用对「它没了」
 * 给出两套答案，是最难查的那种不一致。
 */
export async function readNestedDir(dir: string): Promise<Dirent[] | undefined> {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (error: unknown) {
    if (missingEntry(error)) {
      return undefined;
    }
    throw error;
  }
}

async function walk(
  dir: string,
  prefix: string,
  entries: readonly Dirent[],
  into: WorkspaceFileRow[],
): Promise<void> {
  for (const entry of entries) {
    const child = path.join(dir, entry.name);
    const relative = `${prefix}/${entry.name}`;
    const kind = await entryKindOf(entry, child);
    if (kind === 'directory') {
      // 走到一半没了的子目录跳过即可——那不是「读不出来」，是它已经不在了。
      const nested = await readNestedDir(child);
      if (nested !== undefined) {
        await walk(child, relative, nested, into);
      }
      continue;
    }
    if (kind !== 'file') {
      continue;
    }
    const row = await rowOf(child, relative, entry.name);
    if (row !== undefined) {
      into.push(row);
    }
  }
}

/**
 * 这一项算哪一类。**只收普通文件与目录，其余（含符号链接）一律 `other`。**
 *
 * 目录进不了 mention（模型拿到的是一条读不出内容的路径）；符号链接与设备节点各自
 * 还带着别的麻烦（目录环、指到工作区外、阻塞读）。
 */
export type EntryKind = 'file' | 'directory' | 'other';

/** `Dirent` 里本模块真正用到的那三问。用例要造 `d_type` 不可用的那一档，需要它。 */
export interface DirentLike {
  isDirectory(): boolean;
  isFile(): boolean;
  isSymbolicLink(): boolean;
}

/**
 * **`d_type` 不是每个文件系统都给。**
 *
 * `getdents` 在 NFS、部分 SMB 挂载、`ftype=0` 的老 XFS 上回 `DT_UNKNOWN`，libuv 照实
 * 映射成 `UV_DIRENT_UNKNOWN` 而 **Node 不做 stat 回退**——于是 `Dirent` 的三问全是
 * `false`。只认 `isFile()` 的实现会把这些项统统丢掉，整个 `uploads/` 一条都列不出来，
 * 而应答仍是一份「成功的空表」。macOS 的 APFS 与 Linux 的 ext4 上 `d_type` 恒有值，
 * 所以这一档**在开发机上跑不出来**；而工作区放在网络盘上是企业用户的现实场景。
 *
 * **回退必须用 `lstat` 而不是 `stat`。** `stat` 跟着符号链接走，于是：
 *
 * - `uploads/环 -> .`：遍历顺着链接一层层往下，但**不会真的无限**——内核对符号链接解析
 *   有层数上限（Darwin 上约 31 层），到了回 `ELOOP`。收敛之前同一份文件已经被重复列了
 *   几十遍（实测一份文件列出 32 行）。**也不会栈溢出**：每层递归都在 `await` 后面，
 *   JS 调用栈不增长。
 * - `uploads/外面那份 -> ../secret.txt`：同一件事的另一种形态——它把工作区外的东西
 *   拉进这张表，让「这里列的是用户放进这个工作区的文件」这句话不再成立。
 *
 * **这一关不是安全边界，一个字节的保密性都不买。** `Read` 在工作区作用域下本来就不设
 * 边界：`core/src/tools/guard.ts` 的 `guardReadPath` 解析完只查一份点名的凭证黑名单就
 * 放行，全函数没有任何与工作区根的比较；理由整段写在它上面（「三档模式下 `cat` 都读
 * 得到，而工具面拦下 `Read`——拦住的只有 `Read` 自己」），并有
 * `core/test/tools/boundary-follows-mode.test.ts` 那条「Read 读得到工作区之外」正面锁着。
 * 模型要越界根本不需要这条软链。真正判边界的是 `guardConfinedReadPath`
 * （`Glob` / `Grep` / `image_describe` / 产物那几条），而它比的是**解析之后**的路径，
 * 软链在那儿也占不到便宜。
 *
 * 所以「不列符号链接」买到的是**不重复列举、不让遍历放大**——与上面那条环是同一件事的
 * 两半。要把它当安全边界是另一份 change 的事。
 *
 * `lstat` 看的是链接本身，它既不是文件也不是目录，落进 `other`——「符号链接一律不列」
 * 这条因此仍然成立。
 */
export async function entryKindOf(entry: DirentLike, child: string): Promise<EntryKind> {
  if (entry.isDirectory()) {
    return 'directory';
  }
  if (entry.isFile()) {
    return 'file';
  }
  // 这一问放在回退之前：`d_type` 给得出来的时候，符号链接在这里就出局，不必再问盘。
  if (entry.isSymbolicLink()) {
    return 'other';
  }
  try {
    const info = await lstat(child);
    if (info.isDirectory()) {
      return 'directory';
    }
    return info.isFile() ? 'file' : 'other';
  } catch (error: unknown) {
    // 列举与回问之间被删掉了：跳过这一项。**其余失败照抛**，理由与 `rowOf` 同。
    if (missingEntry(error)) {
      return 'other';
    }
    throw error;
  }
}

/**
 * 取这一份的大小与修改时间。
 *
 * **只吞「它已经不在了」这一种失败。** 裸 `catch` 会把 EACCES / EPERM / ELOOP 一并
 * 吞掉且不留痕迹——`chmod 400 uploads` 就是现成的复现：目录的 `r` 位还在，`readdir`
 * 成功；`x` 位没了，每一次 `lstat` 都 EACCES，于是整份列举变成一次**干净的成功空表**，
 * 界面照着画「这里还没有文件」。那正是本模块开头立规矩要消灭的那一档，
 * 也是 {@link readTopDir} / {@link readNestedDir} 守住的同一条纪律。
 *
 * 用 `lstat` 而不是 `stat`：走到这里的一定已经判成普通文件，两者对普通文件同解，
 * 而统一用 `lstat` 才不会给「跟着链接走」留下第二个入口。
 */
async function rowOf(
  file: string,
  relative: string,
  name: string,
): Promise<WorkspaceFileRow | undefined> {
  try {
    const info = await lstat(file);
    return { path: relative, name, bytes: info.size, modifiedAt: info.mtimeMs };
  } catch (error: unknown) {
    if (missingEntry(error)) {
      return undefined;
    }
    throw error;
  }
}

/**
 * 「它已经不在了」的三种码。用户正在整理这个目录时，这是常态而不是故障。
 *
 * - `ENOENT`：删了。
 * - `ENOTDIR`：路径中间那一段从目录变成了文件（删掉 `照片/` 换一份同名文件就是这一档）。
 * - `ESTALE`：**NFS 上的规范形态**——「这个文件句柄指向的东西没了」，通常是另一台机器
 *   删掉了它。
 *
 * **`ESTALE` 不是凑数的。** 本模块整段 `lstat` 回退的论证（见 `entryKindOf`）就是为
 * NFS 这类不给 `d_type` 的文件系统写的；那么同一条路径上必然也会遇到 NFS 专属的错误码。
 * 漏掉它，那道特意为 NFS 加的防线会被同一个场景里的另一个码从背后绕开：工作区在网络盘
 * 上、另一台机器删了一份文件，选择器整个塌成「读不出来」——而用户什么都没做错。
 */
export function missingEntry(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'ESTALE';
}

/** 新的在前；同一毫秒时按路径定序，好让同一份目录每次列出来的次序一样。 */
function byRecency(left: WorkspaceFileRow, right: WorkspaceFileRow): number {
  return right.modifiedAt - left.modifiedAt || left.path.localeCompare(right.path);
}

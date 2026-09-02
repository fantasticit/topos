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
 *   「我明明放进去了」和「这个功能坏了」。
 * - **递归子目录。** 用户往这里丢的可能是一整个文件夹；不递归的结果正是这个缺陷的
 *   同一种形态（放进去了、挑不到）。**符号链接一律不列**：跟着走会撞上目录环，
 *   而为了一个罕见用法引入无界遍历不划算。
 * - **按修改时间倒序、截断到 {@link UPLOADS_LIST_LIMIT} 并把截断说出来。** 用户刚放
 *   进去的那一份就是他要挑的那一份，所以排序先于截断——反过来（先截断再排序）会把
 *   最新的那个恰好截掉，而那正是这次要修的场景。
 *
 * **已知代价**：遍历不设上界，于是一个塞了十万个文件的 `uploads/` 会在每次打开
 * 选择器时付一次全量 `stat`。设上界的代价是「排序不再总是正确」，两害相权取此。
 */
import { readdir, stat } from 'node:fs/promises';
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
  const entries = await readDirOrMissing(dir);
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
 * 读一层目录。**`undefined` 专门表示「这个目录不存在」**，其余失败原样抛。
 *
 * 两者塌成一个的后果写在文件头上：一次权限错误会被画成一片正常的空白。
 */
async function readDirOrMissing(dir: string): Promise<Dirent[] | undefined> {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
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
    if (entry.isDirectory()) {
      // 走到一半被删掉的目录跳过即可——那不是「读不出来」，是它已经不在了。
      const nested = await readDirOrMissing(child);
      if (nested !== undefined) {
        await walk(child, relative, nested, into);
      }
      continue;
    }
    /*
     * **只收普通文件。** 目录进不了 mention（模型拿到的是一条读不出内容的路径），
     * 符号链接与设备节点则各自还带着别的麻烦（目录环、阻塞读）。
     */
    if (!entry.isFile()) {
      continue;
    }
    const row = await rowOf(child, relative, entry.name);
    if (row !== undefined) {
      into.push(row);
    }
  }
}

/** 列举与 `stat` 之间文件被删掉是常态（用户正在整理这个目录），那一份跳过。 */
async function rowOf(
  file: string,
  relative: string,
  name: string,
): Promise<WorkspaceFileRow | undefined> {
  try {
    const info = await stat(file);
    return { path: relative, name, bytes: info.size, modifiedAt: info.mtimeMs };
  } catch {
    return undefined;
  }
}

/** 新的在前；同一毫秒时按路径定序，好让同一份目录每次列出来的次序一样。 */
function byRecency(left: WorkspaceFileRow, right: WorkspaceFileRow): number {
  return right.modifiedAt - left.modifiedAt || left.path.localeCompare(right.path);
}

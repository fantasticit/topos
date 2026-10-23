/**
 * **一层目录的只读列举**，给「在浏览器里也点得着工作目录」那条降级路用。
 *
 * ## 这一条为什么存在
 *
 * 「Agent 配置」里的工作目录要的是一条**本机绝对路径**。桌面壳里那一格走原生选择器
 * （`pick_path`）；浏览器里没有对等物——`showDirectoryPicker` 只交得出目录名
 * （`project`），交不出 `/Users/me/project`，理由整段写在
 * `topos-app/src/platform/desktop/pick-folder.ts` 的文件头上，那条判断成立。
 *
 * 于是绝对路径只能从**跑在 Node 里的这一侧**来：宿主列一层目录，界面画一个目录浏览器，
 * 用户一级一级走下去，选中的那一刻拿到的就是宿主算出来的规范路径。
 *
 * ## 这道闸买到了什么、没买到什么
 *
 * 买到的是三件，逐条落在代码上：
 *
 * 1. **只读**——全模块只有 `readdir` 与 `stat`，没有任何一处打开文件、更没有一处写。
 *    应答里没有文件，一个字节的内容都不出去。
 * 2. **路径一律规范化**——入参先过 `resolveRealPath`（`@topos/core` 的 `scope/paths.ts`，
 *    先 realpath 逐段解析再词法规范化，本仓这条判定的唯一真相）。因此
 *    `/Users/me/../../etc` 这种写法拿不到一份标着 `/Users/me` 的应答：回去的 `path`
 *    永远是解析之后的那一条，父目录与子项也都由它派生。
 * 3. **不出主目录**——解析完不在 `homedir` 之内就拒（`containsPath`）。
 *
 * **没买到的是保密性，别记错。** 拿得到控制面凭据的调用方本来就能
 * `workspace.upload-path` 把任意绝对路径的**文件内容**拷进工作区，再让模型读出来；
 * 与那一条相比，列几个目录名是严格更小的一件事。这里画主目录这条线，买的是
 * **「这个功能只在用户自己的地盘上工作」这条可解释的边界**，不是"攻击者从此看不到
 * `/etc`"。线画在主目录上而不是工作区上，与 `boundary.ts` 那条写入判定同源：
 * 主目录之内是这台机器的主人自己的地方。
 *
 * **已知代价，如实记着**：主目录之外的目录（`/Volumes/…` 上的外接盘、别人的家目录）
 * 在浏览器里点不到。那不是死路——工作目录那一格仍是个输入框，绝对路径照样手输得进去；
 * 而桌面壳里走的是原生选择器，本模块根本不参与。
 */
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

import { containsPath, resolveRealPath, type PathResolver } from '@topos/core';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';

/** 一次最多回多少个子目录。理由与 `workspace-files.ts` 的 500 同：翻得动、且截断说得出口。 */
export const DIRECTORY_BROWSE_LIMIT = 500;

export interface BrowsedDirectory {
  readonly name: string;
  /** 绝对路径。父目录已经是规范路径，因此这一条也是。 */
  readonly path: string;
}

export interface DirectoryBrowseResult {
  /** 解析之后的当前目录。**不是客户端交上来的那一条**。 */
  readonly path: string;
  /** 上一级；已经走到可浏览范围的顶端时是 `null`，界面据此禁用「上一级」。 */
  readonly parent: string | null;
  readonly directories: readonly BrowsedDirectory[];
  /** 超过 {@link DIRECTORY_BROWSE_LIMIT} 被截断了。**界面必须说出来。** */
  readonly truncated: boolean;
  /**
   * 以 `.` 开头、因而没有列出来的子目录有几个。
   *
   * 隐藏目录不列，是因为主目录下光 `.` 开头的就有几十个，而它们没有一个是用户
   * 想拿来当工作目录的——排在最前面时它们会把真正要挑的那几个挤到屏幕外。
   * **但不许悄悄少几行**（`control/rules/user-facing-copy.md`）：数出来交给界面说。
   */
  readonly hidden: number;
}

export interface DirectoryBrowseInput {
  /** 客户端指名要看的目录；不给则由调用方算一个起点。 */
  readonly target: string;
  /** 可浏览范围的根，也就是用户主目录。 */
  readonly root: string;
  readonly resolver: PathResolver;
}

/**
 * 控制面那一档：算出起点，再列举。
 *
 * 起点的次序是**工作区根 → 主目录**：用户要给 Agent 指的工作目录，绝大多数就在他
 * 当前这个工作区里或它旁边，从主目录起手要多点好几级。工作区根落在主目录之外时
 * （用户把工作区连到了外接盘上）退回主目录——那一档下从工作区根起手会当场撞边界，
 * 摆一个开局就报错的对话框比从主目录起手更糟。
 */
export async function browseDirectoriesFor(
  host: ToposHost,
  params: Record<string, unknown>,
): Promise<DirectoryBrowseResult> {
  const resolver = host.process.pathResolver;
  /*
   * **根在这里就解析成真实路径，此后一路用它。** 留着未解析的那一条会让边界判定
   * 与「有没有上一级」两处同时失准：`homedir` 是 `/var/…`，而工作区根与列举结果都
   * 已经过 realpath 成了 `/private/var/…`（macOS 上 `/var` 是软链）。两条路径逐字节
   * 不同，于是 `containsPath` 判假、起点退回主目录，站在主目录上时又算得出一个
   * 「上一级」——两条都真的红过，写在用例里。
   */
  const root = resolveRealPath(host.process.homedir, resolver);
  const requested = typeof params.path === 'string' && params.path !== '' ? params.path : undefined;
  const target = requested ?? (await startingPointOf(host, root, resolver));
  return browseDirectories({ target, root, resolver });
}

/**
 * 起点：当前工作区的根，落在主目录之外或取不到时用主目录。
 *
 * **取不到不算失败**：工作区标识过期、目录被搬走都会让 `workspaceOf` 抛，而那时用户
 * 要的仍然是一个能打开的目录选择器，不是一句报错。
 */
async function startingPointOf(
  host: ToposHost,
  root: string,
  resolver: PathResolver,
): Promise<string> {
  const workspaceId = host.selectedWorkspaceId;
  if (workspaceId === null) {
    return root;
  }
  try {
    const candidate = resolveRealPath((await host.workspaceOf(workspaceId)).scope.root, resolver);
    return containsPath(root, candidate) ? candidate : root;
  } catch {
    return root;
  }
}

/** 列一层目录。**只回目录，不回文件，也不回任何文件内容。** */
export async function browseDirectories(
  input: DirectoryBrowseInput,
): Promise<DirectoryBrowseResult> {
  // 根也要解析：调用方给的可能是 `~` 那样未解析的写法，而下面每一处比较都只认真实路径。
  const root = resolveRealPath(input.root, input.resolver);
  const here = confine(input, root);
  const entries = await readOneLevel(here);
  const visible: BrowsedDirectory[] = [];
  let hidden = 0;
  for (const name of entries) {
    if (name.startsWith('.')) {
      hidden += 1;
      continue;
    }
    const child = path.join(here, name);
    if (await isDirectory(child)) {
      visible.push({ name, path: child });
    }
  }
  visible.sort((left, right) => left.name.localeCompare(right.name));
  return {
    path: here,
    parent: parentOf(here, root),
    directories: visible.slice(0, DIRECTORY_BROWSE_LIMIT),
    truncated: visible.length > DIRECTORY_BROWSE_LIMIT,
    hidden,
  };
}

/**
 * 把客户端交上来的路径解析成一条真实路径，并判它在不在可浏览范围里。
 *
 * **两步的次序不能换**：先规范化再比较。反过来的话，一条指向范围外的软链在词法上
 * 看着还在范围里就被放行了——`scope/paths.ts` 的文件头把这条写成了不可动摇的规则。
 */
function confine(input: DirectoryBrowseInput, root: string): string {
  if (!path.isAbsolute(input.target)) {
    throw new HostError(
      'INVALID_PARAMS',
      `无法打开目录：${input.target} 不是完整路径。请从目录选择器中逐级进入目标目录，或在输入框中填写以 / 开头的完整路径。`,
      { rpcCode: -32602 },
    );
  }
  const resolved = resolveOrReject(input);
  if (!containsPath(root, resolved)) {
    throw new HostError(
      'PATH_OUTSIDE_HOME',
      `无法打开该目录：${resolved} 不在您的用户主目录之内，浏览器中的目录选择只能在主目录及其子目录中进行。` +
        `请改在主目录中选择，或在输入框中直接填写该目录的完整路径。`,
    );
  }
  return resolved;
}

function resolveOrReject(input: DirectoryBrowseInput): string {
  try {
    return resolveRealPath(input.target, input.resolver);
  } catch (cause) {
    throw new HostError(
      'DIRECTORY_UNREADABLE',
      `无法打开该目录：${input.target} 的位置解析不出来，该路径可能指向一条循环的符号链接。` +
        `请返回上一级重新选择，或在输入框中直接填写目标目录的完整路径。`,
      { cause },
    );
  }
}

/** 走到 `root` 就没有上一级了。**这一格同时是界面上那个按钮的闸**，不另判一次。 */
function parentOf(here: string, root: string): string | null {
  if (here === root) {
    return null;
  }
  const up = path.dirname(here);
  return up === here ? null : up;
}

/**
 * 读一层。**三档失败各说各的话**——把它们塌成一句「读取失败」，用户分不出该去授权、
 * 该返回上一级，还是该重试。
 */
async function readOneLevel(dir: string): Promise<readonly string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.map((entry) => entry.name);
  } catch (cause) {
    throw browseFailure(dir, cause);
  }
}

function browseFailure(dir: string, cause: unknown): HostError {
  const name = path.basename(dir) === '' ? dir : path.basename(dir);
  const code = (cause as NodeJS.ErrnoException).code;
  if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ESTALE') {
    return new HostError(
      'DIRECTORY_MISSING',
      `无法打开「${name}」：该目录已不存在，或它在这一刻已经不是一个目录。请返回上一级，刷新后重新选择。`,
      { cause },
    );
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return new HostError(
      'DIRECTORY_FORBIDDEN',
      `无法打开「${name}」：当前进程没有读取该目录的权限。请在操作系统的隐私与安全设置中授予访问权限后重试，或选择另一个目录。`,
      { cause },
    );
  }
  return new HostError(
    'DIRECTORY_UNREADABLE',
    `无法读取「${name}」：该目录当前不可访问。请稍后重试；若持续失败，请在「设置 → 诊断」中查看运行状态。`,
    { cause },
  );
}

/**
 * 这一项是不是目录。**用 `stat` 而不是 `Dirent` 的三问，也不是 `lstat`。**
 *
 * 与 `workspace-files.ts` 的 `entryKindOf` 刻意不同，两处的语义本来就不一样：那边在
 * **递归遍历**，跟着软链走会重复列举、会把工作区外的东西拉进表，所以软链一律不算；
 * 这边**只列一层、不递归**，而 `~/code -> /Volumes/Data/code` 这种软链恰恰是用户真正
 * 想挑的那个目录——不算它，屏幕上就少了他要找的那一行，且没有一处说得出为什么。
 *
 * 跟着软链走在这里也走不远：环会被内核的层数上限截住并回 `ELOOP`，落进下面那句
 * `false`；而软链指到主目录之外时，用户点进去的那一次会在 {@link confine} 上被拒。
 *
 * **读不出来就当它不是目录**，不抛：一个权限不足的子项不该让整份列举塌掉，另外
 * 几十个读得动的目录一个也列不出来。这与列目录那一层的纪律不冲突——那一层答的是
 * 「这份清单还算不算数」，这一层答的是「这一行摆不摆」。
 */
async function isDirectory(child: string): Promise<boolean> {
  try {
    return (await stat(child)).isDirectory();
  } catch {
    return false;
  }
}

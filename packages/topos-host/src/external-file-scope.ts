import { realpath } from 'node:fs/promises';
import path from 'node:path';
import type { ExternalTask } from '@topos/plugin-external-agent';

/**
 * 一条候选路径**是怎么来的**。
 *
 * 两种来源的可信度差着一整个数量级，认领判据因此不能一视同仁：
 *
 * - `write`：写类工具的成功回执留下的（Claude 的 `Write`/`Edit`/`MultiEdit`、Codex 的
 *   `fileChange`、Gemini 的 `write_file`/`replace`）。**这是"这位 Agent 确实写过这个文件"
 *   的证据**，由 provider 协议本身给出，模型伪造不了。
 * - `mention`：从模型正文里扫出来的 Markdown 链接（`externalFilePaths`）。**那是模型自己
 *   写的字**——一句 `[看这里](/Users/x/.ssh/id_rsa)` 就能造出一条候选。
 *
 * 缺省是 `mention`：新调用点若忘了声明来源，落到严的那一档而不是松的那一档。
 */
export type ExternalFileProvenance = 'write' | 'mention';

export interface ExternalFileScope {
  /** 认领根集合，已 `realpath` 归一；`cwd` 恒在首位（相对路径按它解析）。 */
  readonly roots: readonly string[];
  /** 解析相对路径的基准。根一个都取不到时退回声明值。 */
  readonly base: string;
  /**
   * 用户是否已把整台机器交给这次任务。
   *
   * `access` 不给即最宽档（`ports.ts` 与 `task-types.ts` 都写着「不给即完全放行」），
   * 而授权对话框那一屏的原话是「本任务完全访问……工作目录与工作树不构成强制沙箱」。
   */
  readonly unrestricted: boolean;
}

/**
 * 这次任务**被授权够得着哪些目录**。
 *
 * 三条来源合成一份，缺一条都会让真实改动回显不出来（诊断全文见
 * `openspec/changes/topos-external-agent/diagnosis-file-echo.md`）：
 *
 * 1. `directory.cwd`——实际执行目录（原地档下它就是项目目录，隔离档下是工作树）；
 * 2. `directory.project`——用户选中的项目目录，隔离档下它与 `cwd` 不是一个地方；
 * 3. `access.extraDirs`——档案上显式列出的「额外可访问目录」，团队成员那条路全靠它。
 *
 * 取不到真实落点的目录**直接丢掉**（用户填了一个还不存在的路径是常态），
 * 不让一条坏配置把整份认领判据打成"什么都进不来"。
 */
export async function externalFileScopeOf(task: ExternalTask): Promise<ExternalFileScope> {
  const declared = [task.directory.cwd, task.directory.project, ...(task.access?.extraDirs ?? [])];
  const roots: string[] = [];
  for (const dir of declared) {
    const resolved = await realpath(dir).catch(() => undefined);
    if (resolved !== undefined && !roots.includes(resolved)) {
      roots.push(resolved);
    }
  }
  return {
    roots,
    base: roots[0] ?? task.directory.cwd,
    unrestricted: task.access === undefined || task.access.level === 'full',
  };
}

/** `target` 是否落在 `root` **之内**（`root` 自己不算，越界与绝对路径一律判否）。 */
export function containedIn(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

/**
 * 这个文件能不能被认领成一件产物。
 *
 * ## 执行授权没有放宽，**认领范围放宽了**——这两件事不是一回事
 *
 * 这一支不改变外部程序能读写什么（那由 `--permission-mode` 与沙箱档位决定，本次一字未动）；
 * 它改变的是**哪些文件会被抄进工作区产物库**。而进了产物库就意味着：进 `BlobStore`、
 * 上转录、进「我的文件」，并因此对**后续会话的主模型**（`artifact_search` / `artifact_read`）
 * 与 `connector_send` 可见。**这是一次跨信任域的搬运，必须如实记着。**
 *
 * 与此前相比：旧实现只认 `realpath(task.directory.cwd)` 一个目录，越界一律拒绝；
 * 现在是 `cwd ∪ project ∪ extraDirs`，**外加完全访问档下这位 Agent 确实写过的任意文件**。
 * 而 `@` 直接指派那条路不传 `access`，`unrestricted` 在那里恒为真——也就是说，
 * 那条路上 Agent 在整台机器上改过的文件都会被认领。改一次 `~/.ssh/config`，那份文件就进库了。
 *
 * ## 仍然守住的那一条
 *
 * `mention`（模型在正文里写的路径）**永远只在授权目录内认领**——否则它只要写一个
 * Markdown 链接就能把机器上任意文件抄进产物库。放宽只发生在 `write` 这一档，
 * 也就是**协议事实**（写类工具的成功回执），不是模型的说辞。
 */
export function claimableFile(
  scope: ExternalFileScope,
  target: string,
  provenance: ExternalFileProvenance,
): boolean {
  if (scope.roots.some((root) => containedIn(root, target))) {
    return true;
  }
  return provenance === 'write' && scope.unrestricted;
}

/** 认领根之外的文件保留几段路径。够认出是哪一个，又不把用户的绝对路径写进产物名。 */
const OUTSIDE_SEGMENTS = 3;

/**
 * 产物名。根内取相对根的路径，根外取路径末几段。
 *
 * **不用绝对路径**：产物名会出现在资料库、转录卡片与下载文件名上，把
 * `/Users/<姓名>/…` 整条写进去等于让每一次分享都带上一份本机布局。
 */
export function claimNameOf(scope: ExternalFileScope, target: string): string {
  for (const root of scope.roots) {
    if (containedIn(root, target)) {
      return path.relative(root, target).split(path.sep).join('/');
    }
  }
  return target.split(/[\\/]/u).filter(Boolean).slice(-OUTSIDE_SEGMENTS).join('/');
}

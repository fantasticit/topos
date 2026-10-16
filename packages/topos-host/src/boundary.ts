import path from 'node:path';

import { resolveWithinWorkspace, type PathResolver } from '@topos/core';
import { isCommandTool, runtimeCriticalReason } from '@topos/core/deploy';
import type { BoundaryGuard, BoundaryViolation } from '@topos/core';

export interface DesktopBoundaryInput {
  /** 沙箱边界，也就是工作区根。 */
  readonly workspaceRoot: string;
  readonly resolver: PathResolver;
  /**
   * 数据根（`.topos`）。**「这个文件是运行时必需的吗」只在它之内成立**——
   * 用户项目里也有 `bin/`，把那里的东西一并判成必需是货真价实的误伤。
   */
  readonly agentHome: string;
  /** 用户主目录，用来把命令里的 `~/` 展开成绝对路径。 */
  readonly homedir: string;
}

/**
 * 桌面缺省边界表：工作区外写 / 批量删除 / **动运行时必需的文件**需要人。
 *
 * 库不自带默认表；不注入判定器即没有任何调用需要审批，缺省结局会变成「不可用」。
 *
 * ## 第三条为什么在这里，而不是只在工具面
 *
 * `Write` / `Edit` 走 `guardRuntimeWritePath`，那是**硬拒**，模型改不动。`Bash`
 * 不走它——受限进程里的 `rm` 归沙箱管，而沙箱在 `danger-full-access` 下什么都不管。
 * 那种情形下这一层是唯一还会说话的：它把这次调用变成一次要人点头的审批。
 *
 * **判定不在这里重写一份**：`runtimeCriticalReason` 就是工具面用的那一个
 * （`@topos/core` 的 `scope/runtime-access.ts`）。`.topos` 的布局改一次，两处一起变。
 */
export function createDesktopBoundary(input: DesktopBoundaryInput): BoundaryGuard {
  return (subject): BoundaryViolation | undefined => {
    const raw = subject.input;
    const requested = pathOf(raw);
    if (requested !== undefined && isWriteTool(subject.toolName)) {
      return writeViolation(input, requested, scopeOf(raw));
    }
    if (isCommandTool(subject.toolName)) {
      return commandViolation(input, raw);
    }
    return undefined;
  };
}

/**
 * 写类调用的判定。
 *
 * `scope: 'runtime'` 那条路**不查边界**：它本来就写在工作区之外，而放行到
 * 哪儿为止由 `guardRuntimeWritePath` 说了算。在这里照查一遍的话，每写一份主题都会
 * 弹一次框——而那正是这条路被开放出来要免掉的事，且用户很快就会学会闭眼点同意。
 *
 * ## 要人点头的那条线画在**主目录**上，不画在工作区上
 *
 * 从前是工作区：出了工作区就弹框。那条线与 `Bash` 那条路各说各话——可写档的沙箱可写
 * 集合含整个主目录（`run-driver.ts` 的 `extraWritableRootsByMode`，理由写在那儿），
 * 于是同一个 `~/.npmrc`，`bash` 里一句 `echo >>` 悄悄就写了，`Write` 却要弹框。
 * **两条路的边界不一致，用户看到的就是随机弹框**，而随机弹框教会用户的只有闭眼点。
 *
 * 线画在主目录上之后两条路重新对齐：主目录内不打扰，主目录外（`/usr`、`/etc`、
 * 别人的家目录）要人点头，`.topos` 那几个落点无论在哪都硬拒。
 */
function writeViolation(
  input: DesktopBoundaryInput,
  requested: string,
  scope: string | undefined,
): BoundaryViolation | undefined {
  const expanded = expand(requested, input.homedir);
  const critical = runtimeCriticalReason(input.agentHome, expanded);
  if (critical !== undefined) {
    return outside(requested, input.workspaceRoot);
  }
  if (scope === 'runtime') {
    return undefined;
  }
  try {
    resolveWithinWorkspace(input.workspaceRoot, requested, input.resolver);
    return undefined;
  } catch {
    // 出了工作区不等于要打扰用户——主目录之内仍然是这台机器的主人自己的地方。
  }
  try {
    resolveWithinWorkspace(input.homedir, expanded, input.resolver);
    return undefined;
  } catch {
    return outside(requested, input.workspaceRoot);
  }
}

function commandViolation(
  input: DesktopBoundaryInput,
  raw: unknown,
): BoundaryViolation | undefined {
  const command = commandOf(raw);
  if (command !== undefined && looksDestructive(command)) {
    const hit = tokensOf(command).find(
      (token) => runtimeCriticalReason(input.agentHome, expand(token, input.homedir)) !== undefined,
    );
    if (hit !== undefined) {
      return outside(hit, input.workspaceRoot);
    }
  }
  if (command !== undefined && looksLikeBulkDelete(command)) {
    const deleted = pathsOf(raw);
    return {
      kind: 'delete.bulk',
      count: deleted.length === 0 ? 1 : deleted.length,
      paths: deleted,
      root: input.workspaceRoot,
    };
  }
  return undefined;
}

function outside(target: string, workspaceRoot: string): BoundaryViolation {
  return { kind: 'path.outside', path: target, workspaceRoot, access: 'write' };
}

/** 把 `~/x` 展开成绝对路径。不是 `~/` 开头的原样返回；判定本身只认绝对路径。 */
function expand(target: string, homedir: string): string {
  if (target === '~') {
    return homedir;
  }
  return target.startsWith(`~${path.sep}`) || target.startsWith('~/')
    ? path.join(homedir, target.slice(2))
    : target;
}

/**
 * 这条命令会不会毁掉点什么。
 *
 * **只拦会动手的那几个**：`cat` / `ls` 一份会话日志不该弹审批框——把只读也拦上，
 * 用户一天要点十次同意，然后就学会了闭眼点。
 */
function looksDestructive(command: string): boolean {
  return /(^|[\s;&|(])(rm|rmdir|unlink|shred|truncate|mv|del|Remove-Item)([\s]|$)/i.test(command);
}

function isWriteTool(name: string): boolean {
  return name === 'Write' || name === 'Edit';
}

function pathOf(input: unknown): string | undefined {
  return stringField(input, 'path');
}

function scopeOf(input: unknown): string | undefined {
  return stringField(input, 'scope');
}

function commandOf(input: unknown): string | undefined {
  return stringField(input, 'command');
}

function stringField(input: unknown, key: string): string | undefined {
  if (typeof input !== 'object' || input === null) {
    return undefined;
  }
  const value = (input as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : undefined;
}

/** 命令里那些**看着像路径**的片段。引号一并剥掉——带空格的路径正是那么写的。 */
function tokensOf(command: string): readonly string[] {
  return command
    .split(/[\s;&|]+/)
    .map((token) => token.replace(/^['"]|['"]$/g, ''))
    .filter((token) => token !== '');
}

function pathsOf(input: unknown): readonly string[] {
  if (typeof input !== 'object' || input === null) {
    return [];
  }
  const paths = (input as { paths?: unknown }).paths;
  return Array.isArray(paths)
    ? paths.filter((item): item is string => typeof item === 'string')
    : [];
}

function looksLikeBulkDelete(command: string): boolean {
  return /\brm\b/.test(command) && /(\s-r|\s-rf|\s--recursive)/.test(command);
}

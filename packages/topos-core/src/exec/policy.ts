/**
 * 策略解析：模式的优先级，以及工作区根的解析（design D4）。
 *
 * **工作区根的规范化顺序不可颠倒：先 realpath 再词法规范化。**
 * 该逻辑一行都不在这里重写，直接复用 `src/scope/paths.ts`——顺序颠倒时，
 * 含 `symlink/..` 的 cwd 会被解析成错误的目录，形成绕过；一套边界判定就该只有一份实现。
 */
import type { PathResolver } from '../scope/paths.js';
import { resolveWorkspaceRoot } from '../scope/paths.js';
import type { SessionId } from '../session/types.js';

import {
  UNRESTRICTED_SANDBOX_MODE,
  type SandboxExecutionPolicy,
  type SandboxMode,
} from './sandbox.js';

/**
 * 模式的来源。**要记进遥测**：运维需要能回答「这次为什么是可写的」，
 * 而「是谁定的」与「定成了什么」是两个独立的问题。
 */
export const SANDBOX_MODE_SOURCES = ['approval', 'session', 'deployment'] as const;
export type SandboxModeSource = (typeof SANDBOX_MODE_SOURCES)[number];

export interface ResolveSandboxPolicyInput {
  /** 工作区根，可以是相对路径、可以含软链与 `..`——正因如此才必须由本函数解析。 */
  readonly workspaceRoot: string;
  /**
   * 模式之外额外放行的可写根（如受限子代理的状态目录，design D2）。
   *
   * 与 `workspaceRoot` **同等待遇**：同样先 realpath 再词法规范化。少解析一个，
   * 含 `symlink/..` 的状态目录就会把口子开到别处去——一个被显式声明的可写根，
   * 恰恰是最没有理由少检查一遍的路径。
   */
  readonly extraWritableRoots?: readonly string[] | undefined;
  /**
   * 可写根内部挖掉的洞（`SandboxExecutionPolicy.deniedWritableRoots`）。
   *
   * 同样先 realpath 再词法规范化，且理由更硬：一个**没解析**的禁区可以被
   * `~/.topos` → 软链 绕过去，而绕过去的现象是"策略里写着禁写、日志照样被删"。
   */
  readonly deniedWritableRoots?: readonly string[] | undefined;
  readonly resolver: PathResolver;
  /** 相对路径的基准目录，缺省取进程 cwd。 */
  readonly base?: string | undefined;
  /** 用户**本次显式批准**的模式。一次批准后的提权重试就是一次策略更宽的新调用。 */
  readonly approvedMode?: SandboxMode | undefined;
  /** 会话日志里记录过的模式。 */
  readonly sessionMode?: SandboxMode | undefined;
  /**
   * 部署默认。**必填**：缺省本身就是一个策略决定，库替部署方选一个
   * 等于把安全等级藏进依赖里。
   */
  readonly deploymentMode: SandboxMode;
  readonly sessionId?: SessionId | undefined;
}

export interface ResolvedSandboxPolicy {
  readonly policy: SandboxExecutionPolicy;
  readonly modeSource: SandboxModeSource;
}

function pickMode(input: ResolveSandboxPolicyInput): {
  mode: SandboxMode;
  source: SandboxModeSource;
} {
  if (input.approvedMode !== undefined) {
    return { mode: input.approvedMode, source: 'approval' };
  }
  if (input.sessionMode !== undefined) {
    return { mode: input.sessionMode, source: 'session' };
  }
  return { mode: input.deploymentMode, source: 'deployment' };
}

/**
 * 解析一次执行的策略：**显式批准的模式 > 会话记录的模式 > 部署默认**。
 *
 * 优先级与方向无关——批准既可能放宽也可能收紧，"批准"表达的是"这一次由谁说了算"，
 * 不是"总是更宽"。把它实现成 `max(宽度)` 会让"临时降权跑一条命令"变得不可能。
 */
export function resolveSandboxPolicy(input: ResolveSandboxPolicyInput): ResolvedSandboxPolicy {
  const { mode, source } = pickMode(input);
  const resolveRoot = (root: string): string =>
    resolveWorkspaceRoot(root, { resolver: input.resolver, base: input.base });
  const workspaceRoot = resolveRoot(input.workspaceRoot);
  const extra = (input.extraWritableRoots ?? []).map(resolveRoot);
  const denied = (input.deniedWritableRoots ?? []).map(resolveRoot);

  return {
    policy: {
      mode,
      workspaceRoot,
      // 没声明就**没有这个字段**，而不是一个空数组：空数组读起来像「声明过、只是空的」，
      // 而这两件事在审策略时不是一回事。
      ...(extra.length === 0 ? {} : { extraWritableRoots: extra }),
      ...(denied.length === 0 ? {} : { deniedWritableRoots: denied }),
      ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
    },
    modeSource: source,
  };
}

/**
 * 是否为不受限模式。
 *
 * 调用方据此走**显式分支**直接启动原命令行（design D2）：绕过是一条看得见的分支，
 * 而不是 provider 内部的一个 if——后者一旦写错，受限策略会静默变成不受限执行。
 */
export function isUnrestricted(policy: SandboxExecutionPolicy): boolean {
  return policy.mode === UNRESTRICTED_SANDBOX_MODE;
}

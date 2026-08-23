/**
 * 策略解析：模式的优先级，以及工作区根的解析（design D4）。
 *
 * **工作区根的规范化顺序不可颠倒：先 realpath 再词法规范化。**
 * 该逻辑一行都不在这里重写，直接复用 `src/scope/paths.ts`——顺序颠倒时，
 * 含 `symlink/..` 的 cwd 会被解析成错误的目录，形成绕过；一套边界判定就该只有一份实现。
 */
import type { PathResolver } from '../scope/paths.js';
import { resolveWorkspaceRoot } from '../scope/paths.js';
import type { AutomationPreapproval } from '../security/types.js';
import type { SessionId } from '../session/types.js';

import {
  UNRESTRICTED_SANDBOX_MODE,
  narrowPolicyForAutomation,
  type SandboxExecutionPolicy,
  type SandboxMode,
} from './sandbox.js';

/**
 * 模式的来源。**要记进遥测**：运维需要能回答「这次为什么是可写的」，
 * 而「是谁定的」与「定成了什么」是两个独立的问题。
 *
 * `preapproval` 是第四格（`topos-automation` design §3.3）。它本可以搭 `approval`
 * 的车——预批准喂进来的确实是一个"已批准的模式"——但那样 `modeSource: 'approval'`
 * 就成了假话：**一个从未有人点头的运行，日志里会写着"用户批准的"**。
 * 这个闭集存在的全部理由就是回答「这次为什么是可写的」，让它撒一次谎等于把它废掉。
 */
export const SANDBOX_MODE_SOURCES = ['approval', 'preapproval', 'session', 'deployment'] as const;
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
  /**
   * 这是一次**自动化（无人值守）运行**，且用户为它定过一份预先批准。
   *
   * 它一次表达两件事，而**两件必须同时成立**（design §3.2）：
   *
   *  1. 模式来自这份预批准（来源记为 `preapproval`，不冒充 `approval`）；
   *  2. 可写集合按 {@link narrowPolicyForAutomation} 收窄——**宿主那份
   *     `extraWritableRoots`（在本仓是整个 `$HOME`）进不来**。
   *
   * 拆成两个字段就等于允许只配一半，而单独任何一半都有洞：只收窄挡不住工作区内的
   * `rm -rf`，只按类别放行挡不住逐个文件覆写。
   *
   * 放行哪些边界类别由 `applyPreapproval` 在管线的强制点上判，本函数不看那一半——
   * 沙箱策略与审批裁决是两条独立的路，这里只负责**能写哪儿**。
   */
  readonly preapproval?: AutomationPreapproval | undefined;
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
  /*
   * 预批准排在**显式批准之后、会话记录之前**。
   *
   * 排在显式批准之后：那是用户当场对这一次调用点的头，比一份常驻策略更具体。
   * 排在会话记录之前：一次自动化运行的边界由任务定义说了算，让它被某条历史会话
   * 记下来的模式改写，等于让"这条任务能写哪儿"取决于上一次谁在这条会话里干过什么。
   */
  if (input.preapproval !== undefined) {
    return { mode: input.preapproval.approvedMode, source: 'preapproval' };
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

  const policy: SandboxExecutionPolicy = {
    mode,
    workspaceRoot,
    // 没声明就**没有这个字段**，而不是一个空数组：空数组读起来像「声明过、只是空的」，
    // 而这两件事在审策略时不是一回事。
    ...(extra.length === 0 ? {} : { extraWritableRoots: extra }),
    ...(denied.length === 0 ? {} : { deniedWritableRoots: denied }),
    ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
  };

  return {
    // 收窄放在**这里**而不是让调用方少传一个 `extraWritableRoots`：
    // `resolveSandboxPolicy` 是策略的唯一入口，把"自动化运行能写哪儿"写成它的一条
    // 分支，就没有第二条路能绕过去；靠调用方自觉的话，忘了那一刻不会有任何地方报错。
    policy: input.preapproval === undefined ? policy : narrowPolicyForAutomation(policy),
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

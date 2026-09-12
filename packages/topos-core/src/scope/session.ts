/**
 * 会话作用域。
 *
 * 唯一值得强调的性质：**会话默认 cwd 一经确定不可变**（design §2）。
 * 若默认值可变，agent 只要 `cd` 一下就可能让后续路径解析的基准悄悄漂移。
 * 命令工具给单个子进程的结构化 cwd 覆盖不属于改写本值：它不跨调用保留，
 * 也不改变 `workspaceRoot` 这条沙箱边界。
 * 因此双保险：
 *  - 类型层面全部 `readonly`，且对象 `Object.freeze` —— ESM 是严格模式，赋值直接抛 `TypeError`；
 *  - 运行时提供 `assertSessionCwd()`，在真正拿 cwd 去执行东西之前比对观测值。
 *
 * 第二条不是多余的：冻结只挡得住改这个对象，挡不住某处「另算了一个 cwd」再传下去。
 * 断言把那种漂移变成显式失败。
 */
import type { AgentHomeLayout, SessionPaths } from './home.js';
import { ScopeError } from './errors.js';
import { type WorkspaceScope, resolveInWorkspace } from './workspace.js';

export interface SessionScope {
  readonly userId: string;
  readonly workspaceId: string;
  readonly sessionId: string;
  /** 继承自工作区的沙箱边界，会话不得自行改写。 */
  readonly workspaceRoot: string;
  /** 一经确定不可变，且保证落在 `workspaceRoot` 之内。 */
  readonly cwd: string;
  readonly paths: SessionPaths;
}

export interface CreateSessionScopeInput {
  readonly workspace: WorkspaceScope;
  readonly layout: AgentHomeLayout;
  readonly sessionId: string;
  /** 缺省为工作区根。相对路径以工作区根为基准；越界即拒绝。 */
  readonly cwd?: string | undefined;
}

export function createSessionScope(input: CreateSessionScopeInput): SessionScope {
  const { workspace, sessionId } = input;
  const paths = input.layout.session(workspace.userId, workspace.workspaceId, sessionId);
  const cwd = input.cwd === undefined ? workspace.root : resolveInWorkspace(workspace, input.cwd);
  return Object.freeze({
    userId: workspace.userId,
    workspaceId: workspace.workspaceId,
    sessionId,
    workspaceRoot: workspace.root,
    cwd,
    paths,
  });
}

/**
 * 断言观测到的 cwd 仍是会话确定的那一个。
 * 在用 cwd 启动子进程、解析相对路径之前调用它——不一致意味着某处偷偷换了工作目录。
 */
export function assertSessionCwd(scope: SessionScope, observed: string): void {
  if (observed !== scope.cwd) {
    throw new ScopeError(
      'SESSION_CWD_IMMUTABLE',
      `会话 ${scope.sessionId} 的 cwd 一经确定不可变：期望 ${scope.cwd}，观测到 ${observed}。`,
    );
  }
}

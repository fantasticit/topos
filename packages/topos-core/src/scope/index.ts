/**
 * 作用域四层：user → workspace → session → run（design §2）。
 *
 * 本子模块只负责前三层的**身份与路径**：AGENT_HOME 布局、工作区边界、会话 cwd。
 * run 层属于运行时循环，不在这里。
 *
 * 对外最重要的两件事：
 *  - `resolveWorkspaceRoot()` / `resolveWithinWorkspace()` 是**沙箱边界的判定依据**，
 *    `topos-sandbox` 阶段直接复用，不另起一套；
 *  - `WorkspaceScope.root` 即 `SandboxPolicy.workspaceRoot`，全局只此一份事实。
 */
export * from './errors.js';
export * from './paths.js';
export * from './home.js';
export * from './workspace.js';
export * from './runtime-access.js';
export * from './session.js';

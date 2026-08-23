/**
 * Node 适配层：把 Node 内置模块的能力包装成本包内部端口的具体实现。
 *
 * 本包的其余部分一律以**端口注入**的方式消费外部能力（design D4），因此必须有
 * 一处集中的地方把端口接到真实的 Node 上——就是这里。集中的好处是可审计：
 * 「本包一共在哪些地方碰了操作系统」这个问题有确切答案，而不是散落各处。
 *
 * 本层不含任何策略与判定，只做最薄的转接。判定留在 `src/scope/` 等消费方，
 * 那里才有上下文；适配层做判定等于把安全逻辑藏进最不该藏的地方。
 */
export {
  bootstrapFile,
  readBootstrap,
  writeBootstrap,
  type BootstrapDeps,
  type BootstrapRecord,
} from './bootstrap.js';
export { createNodePathResolver } from './path-resolver.js';
export { createNodeProcessRunner } from './process-runner.js';
export { createNodeWorkspaceFs } from './workspace-fs.js';
export { createNodeExpertSource, type NodeExpertSourceOptions } from './expert-source.js';
/*
 * 专家包（`topos-expert-market` 第 4 步）。判定一条都不在这里：清单解析在
 * `expert/package.ts`、名册在 `expert/roster.ts`，这一层只负责去盘上取字节。
 */
export { readExpertPackage, type NodeExpertPackage } from './expert-package.js';
/*
 * 技能那一整块（来源、解压、安装、`skill_install`）搬去了 `@topos/plugin-skill`。
 * 目录布局（`<ws>/skills/<name>/SKILL.md`）与 `SKILL_FILE_NAME` / `USER_SKILLS_DIRNAME`
 * 两个名字留下——前者在 `WorkspacePaths.skills` 上，后两个在 `@topos/core/protocol` 里，
 * 都是**布局**不是能力，插件没装的时候那条路径照样存在。
 */
/*
 * 流程来源的 Node 实现搬去了 `@topos/plugin-workflow/node`。目录布局
 * （`<ws>/workflows/<name>/WORKFLOW.md`）留在这里——它是运行时的地基，
 * 插件没装的时候那条路径照样存在。
 */
/*
 * 团队来源的 Node 实现搬去了 `@topos/plugin-team/node`。目录布局
 * （`<ws>/teams/<name>/TEAM.md`）留在这里——它是运行时的地基，
 * 插件没装的时候那条路径照样存在（宿主的资产面读的就是它）。
 */
export { createNodeSandboxHost } from './sandbox-host.js';
export { createNodeSandboxProbe } from './sandbox-probe.js';
export {
  WINDOWS_CONFINE_ENV,
  locateWindowsConfineRunner,
  resolveWindowsConfineArgv,
  resolveWindowsConfineLauncher,
  type WindowsLauncherInput,
} from './windows-launcher.js';
export type { AgentShell, AgentShellInput, ShellDialect } from './agent-shell.js';
export { AGENT_SHELL_ENV, resolveAgentShell } from './agent-shell.js';
export type { AgentProcessEnvInput } from './agent-env.js';
export { buildAgentProcessEnv } from './agent-env.js';
export { createNodePromptFileSystem, createNodePromptWatcher } from './prompt-fs.js';

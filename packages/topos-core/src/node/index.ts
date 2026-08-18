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
export {
  SKILL_FILE_NAME,
  createNodeSkillSource,
  type NodeSkillSourceOptions,
} from './skill-source.js';
export { installSkills, type InstallSpec } from './skill-install.js';
export {
  SKILL_INSTALL_CHOICES,
  SKILL_INSTALL_TOOL_NAME,
  createSkillInstallTool,
  type SkillInstallToolOptions,
} from './skill-install-tool.js';
export { createNodeExpertSource, type NodeExpertSourceOptions } from './expert-source.js';
export {
  createNodeWorkflowSource,
  type NodeWorkflowSource,
  type NodeWorkflowSourceOptions,
} from './workflow-source.js';
export { createNodeTeamSource, type NodeTeamSourceOptions } from './team-source.js';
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

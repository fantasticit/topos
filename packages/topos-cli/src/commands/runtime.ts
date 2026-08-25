/**
 * 与 `@topos/core` 的装配点（**本包唯一一处**）。
 *
 * 其余命令拿到的都是已经装好的东西：一个 `ProcessContext`、一个 `RunBody`。
 * 集中一处不是洁癖——`createProcessContext` 一旦散落在各命令里，
 * 「这次跑的到底是哪套沙箱策略」就得逐个命令去读，而那正是安全配置最不该有的形态。
 *
 * **本文件只剩转出**：装配本身按关注点分在 `runtime-*.ts` 五份里，理由是单文件
 * 有效行数逼近 500 就意味着它承担了过多职责（`rules/coding-standards.md` §1.5.3）。
 * 这里保留为入口，是因为「装配点只有一个名字」这句话本身有价值——
 * 十几处 `import { openProcess } from './runtime.js'` 说的就是这句话。
 *
 *  - `runtime-scopes.ts` —— 进程 / 传输层 / 工作区 / 会话怎么开出来；
 *  - `runtime-plugins.ts` —— 外部内核级插件的授信与加载；
 *  - `runtime-options.ts` —— 一次运行的入参契约与缺省轮数预算；
 *  - `runtime-capabilities.ts` —— 探测「这台机器这一次能做什么」；
 *  - `runtime-plugin-wiring.ts` —— 把十一个随包能力块拼成 `AgentConfig` 的四个键；
 *  - `runtime-run-body.ts` —— 一次运行的生命周期躯干。
 *
 * **转出面与拆分之前逐字相同**：`capabilitiesOf` / `pluginWiringOf` / `sandboxUsableFor`
 * 这几个此前是文件私有的，拆分之后它们必须在各自模块上具名转出（跨文件没有别的走法），
 * 但**一个都不从这里再转出去**——否则"本包内部的装配细节"会悄悄变成对外承诺。
 */
export { openProcess, endpointTransport, openWorkspace, openSession } from './runtime-scopes.js';
export type { ProcessOptions, WorkspaceOptions } from './runtime-scopes.js';

export { bootCliKernelPlugins } from './runtime-plugins.js';
export type { CliKernelPluginContributions, KernelPluginBootDeps } from './runtime-plugins.js';

export { DEFAULT_TURN_BUDGET } from './runtime-options.js';
export type { AgentRunOptions, RunPhase, TurnRunOptions } from './runtime-options.js';

export { COMMAND_STILL_AVAILABLE, commandRemedyOf } from './runtime-capabilities.js';

export { respondersOf, createTurnRunBody, createAgentRunBody } from './runtime-run-body.js';

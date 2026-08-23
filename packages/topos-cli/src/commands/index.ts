/**
 * `src/commands/` —— 命令面。
 *
 * 本目录是**唯一认识 `@topos/core` 运行时入口**的地方（其余各层只认 `/protocol`），
 * 也是唯一碰文件系统与进程环境的地方。分派逻辑集中在 `dispatch`：
 * 一个命令一条分支，退出码一律由被调用方返回，**这里不自己编码任何映射**。
 */
export { parseArgs, TRANSPORTS } from './args.js';
export type { ArtifactFilter, ParsedCommand, RunArgs, TransportKind } from './args.js';

/**
 * **后台服务那一组（`daemon*.ts`）刻意不在转出面上。**
 *
 * 判据与 `createScriptedConnector` 那条一模一样：**它有没有给出转出面上还没有的、
 * 且现在真有人要的能力**。答案是没有——本仓里一个消费者都没有。桌面宿主
 * （`@topos/host`）是另一个组合根，**它不依赖本包**；而壳现在**直接执行宿主的入口
 * 脚本**（`sidecar/bin/topos-host.mjs`），中间连命令行这一层都不再隔——这一组东西
 * 因此比从前更没有跨包消费者。
 *
 * 而这张清单上的每一个名字都是**公开承诺**（`test/entrypoints.test.ts` 的原话：
 * 「多一个名字是无意中许下的承诺」）。这一组读的是 `@topos/host` 写下的两份记录，
 * 那份格式的主人在那边——转出去等于替别人的格式许一个诺。
 *
 * 真有跨包消费者的那一天再加，一并把 `entrypoints` 那张清单补上。
 */

export {
  DEFAULT_USER_ID,
  DEFAULT_WORKSPACE_ID,
  ENV_KEYS,
  FILL_USAGE_FIELDS,
  FILL_USAGE_SHORTHAND,
  readConfig,
} from './config.js';
// `USAGE_SCOPES` 刻意不从这里转出：它已经在渲染层的转出面上（口径是呈现的词汇，
// 环境变量只是它的一个取值来源）。同一个名字从两处转出，包入口上就成了一次
// 星号导出的歧义——而歧义的解法是**静默丢掉那个名字**，没有任何人会看见。
export type { EnvTable, ModelEndpointConfig, ToposConfig } from './config.js';

export { SANDBOX_UNAVAILABLE_CODE, exitCodeOf } from './exit.js';
export type { RunResultFacts } from './exit.js';

export { driveRun } from './drive.js';
export type { RunDriverOptions, RunReport } from './drive.js';

export { serveRun } from './serve.js';
export type { RunBody, RunChannel, RunOutcomeFacts, ServeRunOptions } from './serve.js';

/**
 * **`createScriptedConnector` 刻意不在其列。** 它是测试替身（存在理由就是
 * "不必先起一个真端点"），而转出去等于向外承诺它会一直在。
 *
 * 判据不是"它像不像测试代码"，而是**它有没有给出转出面上还没有的能力**：
 * 没有。它整个身子就是 `createInProcessTransportPair()` 加 `serveRun()`，
 * 两者都已经在转出面上；宿主要脚本化一次运行，八行就能自己拼出来，
 * 而且拼出来的那份归它自己维护。留着它，我们就得为一个只有测试在用的形状
 * 承担破坏性变更的代价。
 */
export { createInProcessConnector } from './connect.js';
export type { InProcessConnectorDeps } from './connect.js';

export { runCommand } from './run.js';
export type { ConnectSpec, RunCommandDeps, RunConnection, RunConnector } from './run.js';

export { collectDoctorFacts, doctorCommand, doctorExitCode, formatDoctor } from './doctor.js';
export type { DoctorDeps, DoctorFacts, EndpointProbe } from './doctor.js';

export { replayCommand, replayEvents } from './replay.js';
export type { ReplayDeps } from './replay.js';

/**
 * 现场导出。转出的只有**命令本身**。
 *
 * `src/report/` 整个目录不在转出面上：宿主要的是 `topos report` 这条命令，
 * 而不是我们的收集器与字段登记表——后者一旦成为契约，往登记表上加一个字段
 * 就成了破坏性变更，而那张表本来就该随协议一起长。
 *
 * **运行索引也退出了转出面。** 它曾经在这儿，理由是"运行标识不进任何持久记录，
 * 别的宿主接协议时会撞上同一堵墙，而这份索引是它们唯一能复用的东西"。
 * `@topos/core` 现在自己有了 `ProcessContext.runIndex`，那堵墙被拆在了库里——
 * 于是本包再转出一份，就成了第二套键格式与第二套清理策略，
 * 而"每个宿主各记一份互不相通的索引"正是当初报上去的那个问题本身。
 */
export { reportCommand, formatReport } from './report.js';
export type { ReportArgs, ReportDeps } from './report.js';

export { SELECTION_DOC_KEY, readSelection, resolveWorkspaceId, wsCommand } from './ws.js';
export type { WsAction, WsDeps } from './ws.js';

/**
 * 产物命令面。转出的是**命令与它的排版函数**：Web 宿主要自己画资料库页时，
 * 排版归它自己，但"已清理与不存在是两句话"这条不该由每个宿主各自重新发现——
 * 因此 `artifactDetail` 也在转出面上，它是那条口径的落点。
 */
export { artifactCommand, libraryCommand } from './artifact.js';
export type { ArtifactAction, ArtifactDeps } from './artifact.js';
export {
  EMPTY_LIST_HINT,
  EMPTY_SEARCH_HINT,
  artifactDetail,
  artifactLine,
} from './artifact-format.js';
export type { ArtifactDetailInput } from './artifact-format.js';

export { createPlainPrinter, plainLine } from './plain.js';
export type { PlainPrinter } from './plain.js';

export { mountInkTui } from './tui.js';
export type { MountOptions, MountTui, MountedTui } from './tui.js';

/**
 * 持续会话的界面宿主。与 `mountInkTui` 同一个理由转出：它是**换渲染库要动的
 * 那一处接缝**，宿主若要自己实现一套界面，接的就是这个形状。
 */
export { mountReplUi } from './repl-tui.js';
export type { MountedRepl, RenderRepl, ReplShellFacts, ReplUi, ReplUiOptions } from './repl-tui.js';

/** 状态栏上的"我在哪儿"。纯函数、无子进程，宿主自己拼状态栏时用得上。 */
export { gitBranchOf, shortenPath } from './place.js';

export { dispatch } from './dispatch.js';
export type { DispatchDeps } from './dispatch.js';

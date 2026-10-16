/**
 * `@topos/plugin-subagent` —— 子代理：**上下文防火墙**。
 *
 * 它此前是 `@topos/core` 的 `src/subagent/` + `src/tools/subagent-tools.ts` +
 * `src/composition/subagent.ts` + `src/composition/subagent-suite.ts` +
 * `prompts/34-subagent.md`，一共五处。硬切 C5 之后 core 那边连**词汇表**也不留了：报告是本插件
 * 命名空间下的扩展会话事件（`events.ts`，内联封存模型投影与历史卡），线上只有本插件那张键控卡
 * （`presenter.ts`），平台通用渲染。
 *
 * **一条实现、一条投影规则、一个装配字段都没留下**：`AgentConfig.subagent`、
 * `prompt-flags.ts` 里那一行、`BUILTIN_AGENT_EXTENSIONS` 里那一条、
 * `WorkAssignee` 里那一支硬编码的 `{ kind: 'subagent' }`，全都跟着走了。
 *
 * ## 各模块守什么
 *
 *  - `types.ts`：形状与词汇表；`assignee.ts`：这一支执行者的纯信封入口
 *    （D5：`SUBAGENT_ASSIGNEE_KIND`）；
 *  - `registry.ts`：**账本**——谁在飞、深度多少、谁能掐、掐完什么终态、重启后谁是孤儿。
 *    它经一个**注入的启动函数**驱动执行，不认识执行本身；
 *  - `report.ts`：**投递**——静默入库，以及"结论进父历史、过程不进"；
 *  - `child.ts`：**驱动**——把一个规格变成一次真的在跑的子会话运行；
 *  - `suite.ts`：把上面四块拼起来的那一处；
 *  - `tools.ts`：模型工具面三件套（派、等、列专家）；
 *  - `runtime.ts`：接进一次运行的那几样（配置口袋、派生运行扩展、提示词目录）。
 *
 * ## 装配
 *
 * 公共入口只导出 API，不改写全局注册表。标准插件入口统一登记投影与运行贡献；
 * 手工组合根若不走 catalog，则要显式装配以下三件事：
 *
 *  1. `extensions: { [SUBAGENT_CONFIG_KEY]: { experts, lifecycleId, newId, … } }`；
 *  2. `agentExtensions: [subagentAgentExtension()]` —— 不给即三个工具一个都不装；
 *  3. `promptDirs` 加上 `subagentPromptDir()`、`promptContext.flags` 并进
 *     `subagentPromptFlags(config)`（两个标志：装没装、派发前问不问用户）。
 *
 * `SUBAGENT_ASSIGNEE_KIND` 的工作项执行体由插件入口贡献到 `WORK_EXECUTOR_SLOT`
 * （`work-executor.ts`）。`subagent_start` 建出来就是 `in_progress` 的项不经过它
 * （`dispatch.ts` 第 1 条：建项不派）；别处建好、再推进到进行中的专家项（流程
 * `[专家:x]` 那一步）由它交给本次运行的接手器（`adopt.ts`）起专家执行。
 */
export {
  DEFAULT_MAX_SUBAGENT_DEPTH,
  INTERRUPT_AUTHORITIES,
  SUBAGENT_ASSIGNEE_KIND,
  SUBAGENT_ERROR_CODES,
  SUBAGENT_STATUSES,
  SubagentError,
  subagentAssignee,
  subagentParamsOf,
  type InterruptAuthority,
  type RunningSubagent,
  type SubagentErrorCode,
  type SubagentId,
  type SubagentReport,
  type SubagentSeam,
  type SubagentSpec,
  type SubagentStatus,
} from './types.js';

export {
  DEFAULT_INTERRUPT_GRACE_MS,
  createSubagentRegistry,
  type SubagentLaunch,
  type SubagentLaunchOutcome,
  type SubagentLauncher,
  type SubagentRecord,
  type SubagentRegistry,
  type SubagentRegistryOptions,
} from './registry.js';

export {
  createReportInbox,
  deliverPendingReports,
  renderSubagentReport,
  type DeliverPendingOptions,
  type ReportDeliveryPort,
  type ReportDeliveryResult,
  type ReportInbox,
} from './report.js';

export {
  SUBAGENT_CONTAINER_ID,
  /*
   * **派发确认那两个选项的 id**，转出是给两个组合根的**接线用例**用的：它们要按同一个
   * id 认人，抄一份字面量到用例里，改名那天用例仍然绿着而工具会在「用户明明点了同意」
   * 的情况下拒绝派发。
   *
   * **界面不引它**——两个宿主都把请求里的 id 原样回递（`SKILL_INSTALL_CHOICES` 的
   * 处境一字不差）。摆放顺序是一条安全属性，理由写在 `tools.ts` 的 `confirmRequest` 上。
   */
  SUBAGENT_DISPATCH_CHOICES,
  SUBAGENT_TOOL_NAMES,
  closeSubagentContainer,
  createSubagentTools,
  type SubagentToolName,
  type SubagentToolsOptions,
} from './tools.js';

/*
 * 子代理会话标识与它的反向判定。两者都委托平台的派生会话原语（`@topos/core/protocol`
 * 的 `derivedSessionIdOf`，design §23.10）；宿主按 manifest 登记的记号认派生会话，
 * 不再 import 本包。这里转出是给本包用例与验收包的真实 Wire 用的。
 */
export {
  childAgentConfig,
  childSessionIdOf,
  createChildSessionStarter,
  isChildSessionId,
  type ChildSessionStarterOptions,
  type SubagentExecution,
  type SubagentOutcome,
  type SubagentStarter,
} from './child.js';

export { createSubagentSuite, type SubagentSuite, type SubagentSuiteConfig } from './suite.js';

export {
  SUBAGENT_REPORT_EVENT,
  subagentReportEvent,
  subagentReportPayloadOf,
  type SubagentReportEvent,
  type SubagentReportPayload,
} from './events.js';
export { SUBAGENT_CARD_EVENT, SUBAGENT_DISPATCH_METRIC, SUBAGENT_TOOL_CARD_EVENT } from './wire.js';

export {
  SUBAGENT_ASK_PROMPT_FLAG,
  SUBAGENT_CONFIG_KEY,
  SUBAGENT_PLUGIN_ID,
  SUBAGENT_PROMPT_ID,
  SUBAGENT_PROMPTS_DIR,
  SUBAGENT_PROMPT_FLAG,
  subagentAgentExtension,
  subagentConfigOf,
  subagentPromptDir,
  subagentPromptFlags,
  subagentPromptVars,
  subagentRunContribution,
  type SubagentConfig,
  type SubagentHostConfig,
} from './runtime.js';

export { createSubagentAdopter, type SubagentAdopter, type SubagentAdopterDeps } from './adopt.js';
export { createSubagentWorkExecutorProvider } from './work-executor.js';

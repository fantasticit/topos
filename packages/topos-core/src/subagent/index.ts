/**
 * 子代理（P6 `topos-subagent`）：**上下文防火墙**。
 *
 * 三个模块各守一件事，互不认识：
 *
 *  - `types.ts`：形状与词汇表（唯一的共享契约）；
 *  - `registry.ts`：**账本**——谁在飞、深度多少、谁能掐、掐完什么终态、重启后谁是孤儿。
 *    它经一个**注入的启动函数**驱动执行，不认识执行本身；
 *  - `report.ts`：**投递**——静默入库还是唤醒父代理，以及"结论进父历史、过程不进"。
 *
 * 执行那一半在组合根（`composition/subagent.ts`）：起子会话、按专家裁工具面与沙箱模式。
 * 这条切法的回报是 spec 那句「背后可以是全新子会话，也可以是向别处委托的一轮对话」——
 * 换一个启动函数就换掉整个执行世界，账本与投递一行不用改。
 */
export {
  DEFAULT_MAX_SUBAGENT_DEPTH,
  INTERRUPT_AUTHORITIES,
  REPORT_DELIVERIES,
  SUBAGENT_ERROR_CODES,
  SUBAGENT_MODES,
  SUBAGENT_STATUSES,
  SubagentError,
  type InterruptAuthority,
  type ReportDelivery,
  type RunningSubagent,
  type SubagentErrorCode,
  type SubagentId,
  type SubagentMode,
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
  appendFollowUpQuestion,
  createReportInbox,
  deliverPendingReports,
  renderSubagentReport,
  type DeliverPendingOptions,
  type ReportDeliveryPort,
  type ReportDeliveryResult,
  type ReportInbox,
  type ReportInboxOptions,
} from './report.js';

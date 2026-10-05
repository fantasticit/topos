/**
 * `@topos/plugin-workflow` —— 流程：**工作项树的模板来源**，不是新机制。
 *
 * 它此前是 `@topos/core` 的 `src/workflow/` + `src/tools/workflow-tools.ts`。搬出来
 * 的判据是 proposal 写死的那一条：**core 的公开导出面要变小**。流程满足搬家的全部
 * 前提——零会话事件、零协议事件、零能力接缝、零 loop 钩子、零自有存储（模板只读），
 * 装配期一次性判断之后再不被问。
 *
 * 三个模块各守一件事，分开是因为失败形态不同：
 *
 *  - `parse.ts` 把 markdown 变成**声明**（词法匹配、未知标记必报错）——"这份模板写错了"；
 *  - `instantiate.ts` 把声明变成**一批工作项操作**（纯函数，不认识存储）——"这棵树挂不上去"；
 *  - `diagnostics.ts` 是发现阶段降级换来的**可见性**——"这一份不可用，其余照常"。
 *
 * **本入口零 `node:` 依赖**（有 ESLint 规则守着）。读盘那一份在 `@topos/plugin-workflow/node`。
 */
export {
  WORKFLOW_ERROR_CODES,
  WORKFLOW_MARKERS,
  WorkflowError,
  type WorkflowErrorCode,
  type WorkflowMarker,
  type WorkflowMeta,
  type WorkflowName,
  type WorkflowSource,
  type WorkflowStep,
  type WorkflowTemplate,
} from './types.js';

export { parseWorkflowMeta, parseWorkflowTemplate } from './parse.js';

export {
  instantiateWorkflow,
  type InstantiateWorkflowInput,
  type WorkflowInstantiation,
} from './instantiate.js';

export {
  WORKFLOW_DIAGNOSTIC_UNKNOWN_CODE,
  formatWorkflowDiagnostics,
  mergeWorkflowDiagnostics,
  toWorkflowDiagnostic,
  type WorkflowDiagnostic,
  type WorkflowDiagnosticInput,
} from './diagnostics.js';

export {
  WORKFLOW_LIST_TOOL_NAME,
  WORKFLOW_TOOL_NAMES,
  createWorkflowTools,
  type WorkflowToolName,
  type WorkflowToolsOptions,
} from './tools.js';

export {
  WORKFLOW_PLUGIN_ID,
  WORKFLOW_COMMAND_ID,
  WORKFLOW_CONFIG_KEY,
  WORKFLOW_PROMPT_ID,
  WORKFLOW_PROMPT_FLAG,
  workflowRunContribution,
  workflowToolExtension,
  type WorkflowToolExtensionOptions,
} from './plugin.js';

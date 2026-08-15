/**
 * 流程（P7 `topos-workflow-team`）：**工作项树的模板来源**，不是新机制。
 *
 * 两个模块各守一件事：`parse.ts` 把 markdown 变成**声明**（词法匹配、未知标记必报错），
 * `instantiate.ts` 把声明变成**一批工作项操作**（纯函数，不认识存储）。
 * 分开是因为两者的失败形态不同——前者是"这份模板写错了"，后者是"这棵树挂不上去"。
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
  type WorkflowSubagentMode,
} from './instantiate.js';

export {
  WORKFLOW_DIAGNOSTIC_UNKNOWN_CODE,
  formatWorkflowDiagnostics,
  mergeWorkflowDiagnostics,
  toWorkflowDiagnostic,
  type WorkflowDiagnostic,
  type WorkflowDiagnosticInput,
} from './diagnostics.js';

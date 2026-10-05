/**
 * `@topos/plugin-workflow/node` —— 真读盘的那一半。
 *
 * 与 `@topos/doctor` 切成两个入口是同一条：裸包名那一半要能在没有文件系统的运行时里
 * 跑（解析、实例化、诊断都是纯函数），因此 `node:*` 只许出现在这个子树里，有 ESLint
 * 规则守着。
 */
export {
  WORKFLOW_DIRECTORY_NAME,
  WORKFLOW_FILE_NAME,
  createNodeWorkflowSource,
  workflowRootOf,
  type NodeWorkflowSource,
  type NodeWorkflowSourceOptions,
} from './source.js';

export { WORKFLOW_PROMPTS_DIR, workflowPromptDir } from './prompts.js';

export {
  parseWorkflowCommand,
  workflowCliCommand,
  type WorkflowCommandInput,
  type WorkflowCommandParseResult,
} from './cli-command.js';

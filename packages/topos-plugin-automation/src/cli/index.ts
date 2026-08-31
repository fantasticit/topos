import type { PluginCliCommand } from '@topos/core/extension';

import { parseAutomationArgs } from './args.js';
import { AUTOMATION_CLI_EXIT_CODES, automationCommand } from './command.js';

export const AUTOMATION_CLI_COMMAND: PluginCliCommand = {
  name: 'automation',
  summary: '查看、启用、停用或删除本用户的定时任务',
  help: [
    { kind: 'command', args: 'list', description: '列出当前用户的定时任务。' },
    { kind: 'command', args: 'show <标识>', description: '查看定时任务详情。' },
    { kind: 'command', args: 'rm <标识>', description: '删除定时任务。' },
    { kind: 'command', args: 'enable|disable <标识>', description: '启用或停用定时任务。' },
    { kind: 'note', text: '新建定时任务请在会话中向模型提出。' },
  ],
  async run(context) {
    const parsed = parseAutomationArgs(context.argv);
    if (!parsed.ok) {
      context.io.err(parsed.message);
      return AUTOMATION_CLI_EXIT_CODES.USAGE;
    }
    return await automationCommand(parsed.input, context);
  },
};

export {
  AUTOMATION_ACTIONS,
  AUTOMATION_CREATE_HINT,
  AUTOMATION_CREATE_HINT_LINES,
  parseAutomationArgs,
  type AutomationAction,
  type AutomationCommandInput,
  type AutomationParseResult,
  type AutomationTargetAction,
} from './args.js';
export { AUTOMATION_CLI_EXIT_CODES, automationCommand, type AutomationDeps } from './command.js';
export {
  MAX_LISTED_FAILURES,
  describeTrigger,
  failureLinesOf,
  localStampOf,
  runLinesOf,
  taskDetailLinesOf,
  taskLinesOf,
} from './format.js';

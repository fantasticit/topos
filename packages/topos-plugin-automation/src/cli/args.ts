export const AUTOMATION_ACTIONS = ['list', 'show', 'rm', 'enable', 'disable'] as const;

export type AutomationAction = (typeof AUTOMATION_ACTIONS)[number];
export type AutomationTargetAction = Exclude<AutomationAction, 'list'>;

export const AUTOMATION_CREATE_HINT_LINES: readonly string[] = [
  '新建定时任务请在会话中直接向模型提出，例如：',
  'topos run "每天九点把昨天的进展汇总发给我"',
];

export const AUTOMATION_CREATE_HINT = AUTOMATION_CREATE_HINT_LINES.join('');

export type AutomationCommandInput =
  | { readonly action: 'list' }
  | { readonly action: AutomationTargetAction; readonly taskId: string };

export type AutomationParseResult =
  | { readonly ok: true; readonly input: AutomationCommandInput }
  | { readonly ok: false; readonly message: string };

const invalid = (message: string): AutomationParseResult => ({ ok: false, message });

/** 顶层 `automation` 之后的参数完全归插件解释。 */
export function parseAutomationArgs(argv: readonly string[]): AutomationParseResult {
  const action = argv[0];
  if (action === 'add' || action === 'new' || action === 'create') {
    return invalid(`automation 没有 ${action} 子命令。${AUTOMATION_CREATE_HINT}`);
  }
  if (action === undefined || !(AUTOMATION_ACTIONS as readonly string[]).includes(action)) {
    return invalid(
      `automation 只有 ${AUTOMATION_ACTIONS.join(' / ')} 五个子命令，收到：${action ?? '（空）'}`,
    );
  }
  if (action === 'list') {
    return argv.length > 1
      ? invalid(`未知参数：${String(argv[1])}`)
      : { ok: true, input: { action: 'list' } };
  }
  const taskId = argv[1];
  if (taskId === undefined || taskId.startsWith('-')) {
    return invalid(`automation ${action} 需要一个定时任务标识`);
  }
  return argv.length > 2
    ? invalid(`未知参数：${String(argv[2])}`)
    : {
        ok: true,
        input: { action: action as AutomationTargetAction, taskId },
      };
}

/**
 * 工具名 → 给人看的名字。
 *
 * `ask_user` 这种是**写给模型看的标识**，把它原样摆在转录里等于让用户读接口。
 * 但**认不出的一律原样显示**：硬造一个中文名比露出标识更糟——用户至少还能拿
 * 原名去搜，编出来的名字连查都没法查。
 */
const TOOL_LABELS: Readonly<Record<string, string>> = {
  ask_user: '向用户提问',
  Read: '读取文件',
  Write: '写入文件',
  Edit: '编辑文件',
  Bash: '执行命令',
  // Windows 上命令工具叫 `PowerShell`（`topos-windows-runnable` D-W1）。少这一条
  // 不报错，只是界面上原样显示英文工具名——那种降级没人会去查。
  PowerShell: '执行命令',
  Glob: '按名字找文件',
  Grep: '搜索内容',
  Skill: '装载技能',
  work_create: '任务列表',
  work_update: '任务列表',
  work_query: '任务列表',
  work_waive: '任务列表',
  blackboard_read: '读黑板',
  blackboard_write: '写黑板',
  memory_write: '写入记忆',
  memory_search: '检索记忆',
  artifact_publish: '产物交付',
  artifact_read: '取回产物',
  artifact_search: '检索产物',
  blob_read: '读取附件',
  image_describe: '看图',
  subagent_start: '派出专家',
  subagent_ask: '询问专家',
  subagent_wait: '等待专家',
  workflow_load: '装载流程',
  workflow_start: '启动流程',
};

export function toolLabelOf(name: string): string {
  return TOOL_LABELS[name] ?? name;
}

// Windows 上命令工具叫 `PowerShell`（`topos-windows-runnable` D-W1）：
// 少列一个，那台机器上的命令输出会被当成 markdown 渲染。
const PLAIN_TOOL_OUTPUT = new Set(['Bash', 'PowerShell', 'Grep', 'Glob']);

/**
 * 终端类工具的输出是纯文本，不是 markdown。
 *
 * 丢进 Streamdown 会把 URL 渲成安全检查按钮、把 `200` 粘在芯片后面，
 * 而用户要看的就是那一截 stdout。
 */
export function toolDetailKindOf(name: unknown): 'markdown' | 'plain' {
  return typeof name === 'string' && PLAIN_TOOL_OUTPUT.has(name) ? 'plain' : 'markdown';
}

/** 任务列表那张卡的名字。它不是某个工具，是一整类过程。 */
export const TASK_LIST_LABEL = '任务列表';

const DONE_STATUSES: ReadonlySet<string> = new Set([
  'done',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
]);

export function isDoneStatus(status: string | undefined): boolean {
  return status !== undefined && DONE_STATUSES.has(status);
}

/**
 * 这张卡默认展开还是收起。
 *
 * **运行中的展开、已完成的收起**：干完的东西不该继续占屏幕，而正在跑的要看得见。
 */
export function defaultOpenOf(row: {
  readonly frozen: boolean;
  readonly status?: string | undefined;
}): boolean {
  return !(row.frozen || isDoneStatus(row.status));
}

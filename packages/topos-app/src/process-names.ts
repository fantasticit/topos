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
  BackgroundOutput: '看后台进程',
  BackgroundKill: '收走后台进程',
  Glob: '按名字找文件',
  Grep: '搜索内容',
  Skill: '装载技能',
  skill_install: '安装技能',
  work_create: '任务列表',
  work_update: '任务列表',
  work_query: '任务列表',
  work_waive: '任务列表',
  blackboard_read: '读取黑板',
  blackboard_write: '写入黑板',
  team_start: '召集团队',
  team_create: '组建团队',
  expert_create: '新建专家',
  memory_write: '写入记忆',
  memory_search: '检索记忆',
  memory_remove: '删除记忆',
  artifact_draft: '创建草稿',
  artifact_publish: '产物交付',
  artifact_read: '取回产物',
  artifact_search: '检索产物',
  blob_read: '读取附件',
  image_describe: '看图',
  image_generate: '画图',
  subagent_start: '派出专家',
  subagent_ask: '询问专家',
  subagent_wait: '等待专家',
  workflow_load: '装载流程',
  workflow_start: '启动流程',
  // 外观四件（`@topos/plugin-app-theme`）。缺这几条不报错，只是转录里冒出一行
  // `theme_apply`——而那正是这张表存在的理由。
  theme_list: '查看主题',
  theme_save: '新建主题',
  theme_apply: '切换主题',
  theme_typography: '调整排版',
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

/**
 * 一行过程**是哪一类事**。
 *
 * 一处定义，两个用途：卡片上那枚标签，以及**名字实在编不出来时的退路**。
 * 两者必须是同一个词——不是同一个词的话，同一行会同时出现「子代理」和另一个
 * 说法，用户读到的是两件事。
 *
 * 退路为什么不是行标识：子代理标识按协议是不透明串（`protocol/subagent.ts`
 * 明说不得从中解析出名称），成员的行标识里还裹着工作项标识。把它们摆到屏幕上
 * 就是这次要修的那个毛病本身（同款实测过两次：「等待专家 1391874d-…」）。
 * 一个说得清类别的词，比一串给模型看的字符强。
 */
export const PROCESS_KIND_LABELS: Readonly<Record<string, string>> = {
  subagent: '子代理',
  member: '成员',
  workflow: '流程',
};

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
 * 状态枚举 → 给人看的一档。
 *
 * **认不出的原样返回**，与工具名同一条规矩：协议里状态是可扩展的，将来长出新值时
 * 一个陌生的英文词比一个被吞掉的状态强得多。
 */
export function processState(status: string): string {
  if (status === 'in_progress' || status === 'running') {
    return '运行中';
  }
  if (status === 'done' || status === 'completed') {
    return '已完成';
  }
  if (status === 'blocked') {
    return '受阻';
  }
  if (status === 'failed') {
    return '失败';
  }
  if (status === 'interrupted') {
    return '已中断';
  }
  /*
   * 被叫停是成员那一侧真实存在的终态（`prompts/35-team.md`：做完 `done`、跑砸
   * `failed`、被叫停 `cancelled`）。少这一条不报错，屏幕上只是原样吐一个英文枚举
   * ——而那正好落在最需要说清楚的那一档上。
   */
  if (status === 'cancelled') {
    return '已取消';
  }
  return status;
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

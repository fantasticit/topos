import { appPresentations } from './ui-extensions.js';

const TOOL_LABELS: Readonly<Record<string, string>> = {
  ask_user: '向用户提问',
  Read: '读取文件',
  Write: '写入文件',
  Edit: '编辑文件',
  Bash: '执行命令',
  // Windows 上命令工具叫 `PowerShell`（`topos-windows-runnable` D-W1）。少这一条
  // 不报错，只是界面上原样显示英文工具名——那种降级没人会去查。
  PowerShell: '执行命令',
  BackgroundOutput: '查看后台进程',
  BackgroundKill: '终止后台进程',
  Glob: '按名字找文件',
  Grep: '搜索内容',
  // 外观四件（`@topos/plugin-app-theme`）。缺这几条不报错，只是转录里冒出一行
  // `theme_apply`——而那正是这张表存在的理由。
  // 知识库四件（`@topos/plugin-wiki`）。缺这几条不报错，只是转录里冒出一行
  // `wiki_ingest`——而那正是这张表存在的理由。
  // 定时任务四件（`@topos/plugin-automation`）。缺这几条不报错，只是转录里冒出一行
  // `automation_create`——而那正是这张表存在的理由。
};

export function toolLabelOf(name: string): string {
  return appPresentations.tool(name)?.label ?? TOOL_LABELS[name] ?? name;
}

// Windows 上命令工具叫 `PowerShell`（`topos-windows-runnable` D-W1）：
// 少列一个，那台机器上的命令输出会被当成 markdown 渲染。
const PLAIN_TOOL_OUTPUT = new Set(['Bash', 'PowerShell', 'Grep', 'Glob']);

export function toolDetailKindOf(name: unknown): 'markdown' | 'plain' {
  if (typeof name === 'string') {
    const output = appPresentations.tool(name)?.output;
    if (output !== undefined) {
      return output;
    }
  }
  return typeof name === 'string' && PLAIN_TOOL_OUTPUT.has(name) ? 'plain' : 'markdown';
}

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

export function processState(status: string): string {
  if (status === 'pending') {
    return '待办';
  }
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

  if (status === 'cancelled') {
    return '已取消';
  }
  return status;
}

export function defaultOpenOf(row: {
  readonly frozen: boolean;
  readonly status?: string | undefined;
  readonly reason?: string | undefined;
}): boolean {
  if (row.reason !== undefined && row.reason !== '') {
    return true;
  }
  return !(row.frozen || isDoneStatus(row.status));
}

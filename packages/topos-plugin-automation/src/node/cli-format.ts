import type {
  AutomationRunRecord,
  AutomationTask,
  AutomationTrigger,
} from '@topos/plugin-automation';

const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

const APPROVED_MODE_NAMES = {
  'read-only': '只读',
  'workspace-write': '可写入工作区',
} as const;

const RUN_STATUS_NAMES = {
  claimed: '已提交',
  succeeded: '已完成',
  failed: '执行出错',
  skipped: '已跳过',
} as const;

const FORMATTERS = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = FORMATTERS.get(timeZone);
  if (cached !== undefined) {
    return cached;
  }
  const made = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  FORMATTERS.set(timeZone, made);
  return made;
}

export function localStampOf(epochMs: number, timeZone: string): string {
  const parts = formatterFor(timeZone).formatToParts(new Date(epochMs));
  const pick = (type: string): string => parts.find((part) => part.type === type)?.value ?? '';
  return `${pick('year')}-${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}`;
}

const timeOfDayOf = (hour: number, minute: number): string =>
  `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

export function describeTrigger(trigger: AutomationTrigger, timeZone: string): string {
  if (trigger.kind === 'once') {
    return `${localStampOf(trigger.atEpochMs, timeZone)} 运行一次`;
  }
  if (trigger.kind === 'interval') {
    return `每 ${String(trigger.every)} ${trigger.unit === 'hours' ? '小时' : '分钟'}`;
  }
  if (trigger.kind === 'webhook') {
    return '由 Webhook 触发';
  }
  const at = timeOfDayOf(trigger.at.hour, trigger.at.minute);
  const cadence = trigger.cadence;
  if (cadence.unit === 'weekly') {
    return `每周${WEEKDAY_NAMES[cadence.weekday]} ${at}`;
  }
  if (cadence.unit === 'monthly') {
    return `每月 ${String(cadence.dayOfMonth)} 日 ${at}`;
  }
  return `每天 ${at}`;
}

function nextLineOf(nextEpochMs: number | null, timeZone: string): string {
  return nextEpochMs === null
    ? '  下一次执行：不再执行（运行一次的任务已过执行时刻，或已过生效期末尾）'
    : `  下一次执行：${localStampOf(nextEpochMs, timeZone)}`;
}

export function taskLinesOf(task: AutomationTask, nextEpochMs: number | null): readonly string[] {
  return [
    `${task.taskId}  ${task.name}  ${task.enabled ? '已启用' : '已停用'}`,
    `  执行时间：${describeTrigger(task.trigger, task.timeZone)}（${task.timeZone}）`,
    // Webhook 没有"下一次执行"，这一行整行缺席。
    ...(task.trigger.kind === 'webhook' ? [] : [nextLineOf(nextEpochMs, task.timeZone)]),
    `  工作区：${task.workspaceId ?? '未指定'}  执行权限：${APPROVED_MODE_NAMES[task.approvedMode]}${
      task.networkRead ? ' · 可读取网页' : ''
    }`,
  ];
}

export function taskDetailLinesOf(task: AutomationTask): readonly string[] {
  const { fromDate, untilDate } = task.effectiveRange;
  return [
    // 两端都不设限时**整行缺席**，不写一句"长期有效"占位。
    ...(fromDate === null && untilDate === null
      ? []
      : [
          `  生效期：${fromDate ?? '不限'} 至 ${untilDate ?? '不限'}（按 ${task.timeZone} 的日期）`,
        ]),
    `  允许迟到：${String(task.graceSeconds)} 秒（超过之后本次不再补执行）`,
    '  执行指令：',
    ...task.prompt.split('\n').map((line) => `    ${line}`),
  ];
}

export function runLinesOf(
  runs: readonly AutomationRunRecord[],
  timeZone: string,
  limit: number,
): readonly string[] {
  if (runs.length === 0) {
    return ['  执行记录：暂无'];
  }
  const recent = runs.slice(-limit).reverse();
  return [
    `  执行记录（最近 ${String(recent.length)} 次，共 ${String(runs.length)} 次）：`,
    ...recent.map(
      (one) =>
        `    ${localStampOf(one.at, timeZone)}  ${RUN_STATUS_NAMES[one.status]}` +
        `${one.detail === undefined ? '' : `  ${one.detail}`}`,
    ),
  ];
}

export const MAX_LISTED_FAILURES = 10;

export function failureLinesOf(
  failures: readonly { readonly taskId: string; readonly key: string; readonly error: unknown }[],
): readonly string[] {
  if (failures.length === 0) {
    return [];
  }
  const shown = failures.slice(0, MAX_LISTED_FAILURES);
  const rest = failures.length - shown.length;
  const headline =
    rest === 0
      ? `另有 ${String(failures.length)} 份定时任务无法读取，它们不会被执行：`
      : `另有 ${String(failures.length)} 份定时任务无法读取，它们不会被执行（以下列出其中 ${String(shown.length)} 份）：`;
  return [
    headline,
    ...shown.map(
      (one) =>
        `  ${one.taskId}（${one.key}）：${one.error instanceof Error ? one.error.message : String(one.error)}`,
    ),
    ...(rest === 0
      ? []
      : [`  其余 ${String(rest)} 份与上面这几份在同一个目录下，请到该目录下逐一检查。`]),
  ];
}

/**
 * 四件工具的**回执**：一条任务在屏幕上怎么被说清楚。
 *
 * ## 回执里有两样是必须的，各自防一种失败
 *
 * 1. **调度器此刻的处境**（tasks 5.7）。一条建好了、却没有任何东西会去执行的任务，
 *    是这块能力最坏的失败方式——它在界面上与一条正常任务长得一模一样。那句话由探针
 *    给，本文件**原样转达，一个字不改**：改写等于让同一件事在屏幕上有两种说法。
 * 2. **执行时机**（tasks 5.8）：后台服务未运行、关机休眠期间不执行且不补跑 / 已启动的
 *    那一次可能被中断。措辞与编辑页取**同一个常量**（`../../lifecycle-notice.ts`），
 *    理由写在那个文件上；"应用与后台服务的关系"那一句只对桌面端成立，不在这里。
 *
 * ## 「下一次什么时候跑」由 `evaluateSchedule` 现算，不自己推
 *
 * 它是判定层唯一的真相：本文件再写一遍"每天九点的下一次是明天九点"，就会在夏令时
 * 那两天与真正执行的时刻分岔，而分岔的现象是**回执里写着一个时刻、任务在另一个时刻跑**。
 */
import { AUTOMATION_LIFECYCLE_SCOPE } from '../../lifecycle-notice.js';
import type { AutomationTrigger, AutomationTask } from '../../types.js';
import type { AutomationSchedulerStatus } from '../wiring.js';

/** 星期的中文名。`Weekday` 是 0（周日）到 6（周六），下标就是它自己。 */
const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

const APPROVED_MODE_NAMES = {
  'read-only': '只读',
  'workspace-write': '可写入工作区',
} as const;

const FORMATTERS = new Map<string, Intl.DateTimeFormat>();

/**
 * `hourCycle: 'h23'` 是必须的：`hour12: false` 在部分 ICU 上把午夜格式化成 `24`，
 * 于是"本地 00:00"会被读成第二天——一个只在午夜任务上现形的错。
 */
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

/** 绝对时刻 → 那个时区里的 `YYYY-MM-DD HH:mm`。 */
export function localStampOf(epochMs: number, timeZone: string): string {
  const parts = formatterFor(timeZone).formatToParts(new Date(epochMs));
  const pick = (type: string): string => parts.find((part) => part.type === type)?.value ?? '';
  return `${pick('year')}-${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}`;
}

const timeOfDayOf = (hour: number, minute: number): string =>
  `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

/** 一句人读得懂的触发说明。**给模型转述用**，不是给界面渲染用。 */
export function describeTrigger(trigger: AutomationTrigger, timeZone: string): string {
  if (trigger.kind === 'once') {
    return `${localStampOf(trigger.atEpochMs, timeZone)} 只运行一次`;
  }
  if (trigger.kind === 'interval') {
    return `每 ${trigger.every} ${trigger.unit === 'hours' ? '小时' : '分钟'}`;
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
    return `每月 ${cadence.dayOfMonth} 日 ${at}`;
  }
  return `每天 ${at}`;
}

/** 生效区间那一句；两端都不设限时**整句缺席**，不写一句"长期有效"占位。 */
function rangeLineOf(task: AutomationTask): string | undefined {
  const { fromDate, untilDate } = task.effectiveRange;
  if (fromDate === null && untilDate === null) {
    return undefined;
  }
  return `生效区间：${fromDate ?? '不限'} 至 ${untilDate ?? '不限'}（按 ${task.timeZone} 的日历日）。`;
}

/**
 * "此后不会再有触发"那一句，**按触发形态分两句**：单次任务只有一种原因（那个时刻已过），
 * 重复任务也只有一种（生效区间已过完）。合成一句"或"会让模型把两种原因一起转告。
 */
function noMoreTextOf(trigger: AutomationTrigger): string {
  return trigger.kind === 'once' ? '不会再有，单次任务的时刻已过' : '不会再有，生效区间已过完';
}

/**
 * 一条任务摘出来的几行。
 *
 * `nextEpochMs` 为 `null` 的意思是**此后不会再有触发**，那是一个必须说出口的事实
 * ——不说的话，用户看到的是一条"建好了"的任务。
 */
export function taskLinesOf(task: AutomationTask, nextEpochMs: number | null): readonly string[] {
  return [
    `- ${task.taskId}｜${task.name}｜${task.enabled ? '已启用' : '已停用'}`,
    `  触发：${describeTrigger(task.trigger, task.timeZone)}（${task.timeZone}）`,
    // Webhook 没有"下一次"，等的是调用；这一行整行缺席。
    ...(task.trigger.kind === 'webhook'
      ? []
      : [
          `  下一次：${
            nextEpochMs === null
              ? noMoreTextOf(task.trigger)
              : localStampOf(nextEpochMs, task.timeZone)
          }`,
        ]),
    `  工作区：${task.workspaceId ?? '未指定'}｜执行权限：${executionScopeTextOf(task)}`,
  ];
}

/** 「执行权限」那一格：开启「允许读取网页」时在档位名后注明，关闭时与从前逐字节相同。 */
function executionScopeTextOf(task: AutomationTask): string {
  const mode = APPROVED_MODE_NAMES[task.approvedMode];
  return task.networkRead ? `${mode} · 允许读取网页` : mode;
}

/** 模型这次的改动关掉了「允许读取网页」时那一句；它只能由用户在界面上重新开启。 */
const NETWORK_READ_RESET_TEXT =
  '这次修改涉及任务的指令、工作区、召唤对象、模型或执行权限，已关闭该任务的「允许读取网页」。' +
  '如仍需要，请转告用户在「定时任务」中打开该任务，在「执行权限」里重新开启。';

/**
 * 调度器那两行。
 *
 * 不是 `running` 时**明写"请把这句话转告用户"**：模型读完一段中性的状态描述，
 * 天然倾向于自己消化掉它然后回一句"已经建好了"——而这一档恰恰是用户从界面上看不出来、
 * 只有这条回执说得出的那个事实。
 */
export function schedulerLinesOf(status: AutomationSchedulerStatus): readonly string[] {
  if (status.state === 'running') {
    return [`后台服务：${status.detail}`];
  }
  return [
    `后台服务：${status.detail}`,
    '请把上面这一句原样转告用户——这条任务是否会被执行取决于它。',
  ];
}

export interface TaskReceiptInput {
  /** 第一行：这次到底干了什么。 */
  readonly headline: string;
  readonly task: AutomationTask;
  /** 下一次触发的绝对时刻；此后不会再有时为 `null`。 */
  readonly nextEpochMs: number | null;
  readonly scheduler: AutomationSchedulerStatus;
  /**
   * 带不带那段执行时机说明。
   *
   * 建一条任务时**一律带**；改一条时只在这次把它**改成启用**才带——一次只改提示词的
   * 更新每次都复述一遍执行时机，是噪音而不是信息，而噪音会让真正要紧的那几行沉下去。
   */
  readonly lifecycle: boolean;
  /** 这次修改把「允许读取网页」从开改成了关。 */
  readonly networkReadReset?: boolean | undefined;
}

export function taskReceiptOf(input: TaskReceiptInput): string {
  const { task } = input;
  return [
    input.headline,
    ...taskLinesOf(task, input.nextEpochMs),
    input.networkReadReset === true ? NETWORK_READ_RESET_TEXT : undefined,
    rangeLineOf(task),
    task.enabled
      ? undefined
      : '这条任务当前已停用，一次都不会执行，请告知用户。' +
        '用户要启用时，调 automation_update 把 enabled 设为 true。',
    ...schedulerLinesOf(input.scheduler),
    input.lifecycle ? `执行时机：${AUTOMATION_LIFECYCLE_SCOPE}` : undefined,
  ]
    .filter((line): line is string => line !== undefined)
    .join('\n');
}

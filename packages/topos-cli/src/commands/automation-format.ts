/**
 * `topos automation` 的**渲染**：一条定时任务在终端上怎么被说清楚。
 *
 * ## 它为什么不复用工具回执那一份
 *
 * `@topos/plugin-automation` 里确实有一份很像的（`node/tools/receipt.ts` 的
 * `taskLinesOf`），而它自己第一行就写着**「给模型转述用，不是给界面渲染用」**——
 * 那份文本里有"请把上面这一句原样转告用户""请用 automation_update 把 enabled 设为
 * true"这类只对模型成立的话，照搬到终端上就是让用户读一段写给别人的指令。它也没有
 * 从那个包转出来（`node/index.ts` 的导出面上没有它），因此这里是**另一个读者的另一
 * 份渲染**，不是抄了一份判定。
 *
 * **判定一个字都不在这里**：下一次什么时候触发由 `evaluateSchedule` 现算
 * （`automation.ts`），后台服务此刻怎么样由 `automation-scheduler.ts` 现问。本文件
 * 只负责把已经算好的事实排成行。自己再推一遍"每天九点的下一次是明天九点"，会在夏令
 * 时那两天与真正执行的时刻分岔，而分岔的现象是**屏幕上写着一个时刻、任务在另一个
 * 时刻跑**。
 *
 * 措辞按 `rules/user-facing-copy.md`：不出现内部标识，第二人称一律「您」。
 */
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

/** 运行结局的中文名。**闭集穷举**，少一档编译不过。 */
const RUN_STATUS_NAMES = {
  claimed: '已提交',
  succeeded: '已完成',
  failed: '执行出错',
  skipped: '已跳过',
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

/** 一句人读得懂的触发说明。 */
export function describeTrigger(trigger: AutomationTrigger, timeZone: string): string {
  if (trigger.kind === 'once') {
    return `${localStampOf(trigger.atEpochMs, timeZone)} 运行一次`;
  }
  if (trigger.kind === 'interval') {
    return `每 ${String(trigger.every)} ${trigger.unit === 'hours' ? '小时' : '分钟'}`;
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

/**
 * 「下一次什么时候跑」。
 *
 * `null` 的意思是**此后不会再有触发**（运行一次的任务已过时刻、或已过生效区间末端），
 * 那是一个必须说出口的事实——不说的话，用户看到的是一条"建好了"的任务。
 */
function nextLineOf(nextEpochMs: number | null, timeZone: string): string {
  return nextEpochMs === null
    ? '  下一次执行：不再执行（运行一次的任务已过执行时刻，或已过生效期末尾）'
    : `  下一次执行：${localStampOf(nextEpochMs, timeZone)}`;
}

/** 列表里一条任务占的四行。 */
export function taskLinesOf(task: AutomationTask, nextEpochMs: number | null): readonly string[] {
  return [
    `${task.taskId}  ${task.name}  ${task.enabled ? '已启用' : '未启用'}`,
    `  执行时间：${describeTrigger(task.trigger, task.timeZone)}（${task.timeZone}）`,
    nextLineOf(nextEpochMs, task.timeZone),
    `  工作区：${task.workspaceId ?? '未指定'}  执行权限：${APPROVED_MODE_NAMES[task.approvedMode]}`,
  ];
}

/** `show` 比列表多出来的那几行：生效期、指令正文。 */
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

/**
 * 最近几次的运行记录。
 *
 * **一条都没有时也要说一句**：空白会被读成"它跑过而且一切正常"，而真相多半是它一次
 * 都还没到过点、或者后台服务从没运行过。
 */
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

/**
 * 明细最多列几份。
 *
 * **份数没有任何结构性上界**：一次同步冲突、一次手滑的批量替换、一次半截写入，都能
 * 把整个任务目录变成"读不回来"。整段原样打出去，会把它上面那些（用户真正在找的那条
 * 任务）冲出滚屏——而这一段是列表命令的**倒数第二段**，紧跟着的后台服务那一行是
 * "这些任务到底会不会被执行"唯一的出处。
 *
 * 逐份列出来只为两件事：**照得着修**（每一行带着文件位置）与**认得出是哪一类**
 * （个别文件坏了，还是整个目录读不动）。十份足够回答这两个问题；"一共多少份"那个数
 * 在任何情况下都照实报。
 *
 * 这与 {@link runLinesOf} 的 `limit` 是同一条规矩，只是那一处的上界由调用方给：
 * 执行记录一条任务一份，这一份是整台机器一份，没有第二个调用方要为它挑数。
 */
export const MAX_LISTED_FAILURES = 10;

/**
 * 读不回来的那几份**如实列出来**。
 *
 * 从清单上消失才是最坏的那种：用户看到的是一份短了一条的列表，而那一条仍然在盘上、
 * 仍然不会被执行，没有任何一处说得出它去哪了。**截断也是一种消失**，所以截掉的那些
 * 要连数目带去处一起交代（判据与 `runLinesOf` 的标题一样：两个数都要在）。
 */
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

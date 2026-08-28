/**
 * 诊断信息导出这一段的**界面形状**：宿主给的事实 → 屏幕上认得出的一行。
 *
 * 措辞全在这一侧（与 `session-replay-view.ts` 同一条 D6）：宿主那边一个字的中文都不
 * 为清单编，它只交标识、时刻与来处。
 */

/** 清单上的一条定时任务。 */
export interface DiagnosticsTaskTargetView {
  readonly taskId: string;
  readonly name: string;
  readonly enabled: boolean;
  /**
   * 留下过**几条运行记录**（不是"跑过几次"——一次触发在盘上留两条以上）。
   *
   * **宿主数不出来时缺席**，界面据此说"未能读取"而不是"尚无"：后者是一句肯定的
   * 假话，而运行记录读不出来的那条任务恰恰最该被导出。
   */
  readonly runCount?: number | undefined;
  /** 这份配置为什么读不出来。读得出来就是空串。 */
  readonly unreadable: string;
}

/** 清单上的一条对话。 */
export interface DiagnosticsSessionTargetView {
  readonly sessionId: string;
  readonly workspaceId: string;
  /** 它是什么时候开的。**宿主答不出时是 0**，界面据此不摆时刻，而不是摆一个 1970。 */
  readonly createdAt: number;
  /** 第一句话的头一截。读不到就是空串——**不编一个「未命名会话」**。 */
  readonly title: string;
  /** 由这条定时任务触发出来的。手工开的是空串。 */
  readonly automationTaskId: string;
}

export interface DiagnosticsTargetsView {
  readonly tasks: readonly DiagnosticsTaskTargetView[];
  readonly sessions: readonly DiagnosticsSessionTargetView[];
  /**
   * 这一趟打不开的工作区。**非空即这张清单是不全的**，而界面必须说出来：
   * 用户挑不到某条对话时，"它不在这里"与"这个空间读不开"是两件完全不同的事。
   */
  readonly unreadableWorkspaces: readonly string[];
}

/**
 * 一次导出的回执。
 *
 * `path` 是**宿主给的落点**，界面原样显示、不自己拼；三个计数与体积摆在旁边，让用户
 * （以及收到这份文件的人）一眼看出这份包里到底有什么——一份"0 条"的包与一份导错了
 * 位置的包，在屏幕上原本长得一模一样。
 */
export interface DiagnosticsExportView {
  readonly path: string;
  readonly taskCount: number;
  readonly runCount: number;
  readonly sessionCount: number;
  /** 这份包有多大（字节）。**要发出去之前，用户有权先知道它多大。** */
  readonly bytes: number;
}

/** 用户勾中了什么。**两个空数组即什么都没勾**，那时导出这个动作本身没有意义。 */
export interface DiagnosticsSelectionView {
  readonly taskIds: readonly string[];
  readonly sessionIds: readonly string[];
}

/** 一千为界的进位，与文件管理器的读法一致。 */
const UNITS = ['B', 'KB', 'MB', 'GB'] as const;

/**
 * 字节数说成人话。
 *
 * **不四舍五入到 0**：一份 300 字节的包显示成「0 KB」会让用户以为导出失败了，
 * 而它其实是一份合法的空包。小于一档时保留原单位。
 */
export function byteSizeTextOf(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '';
  }
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000;
    unit += 1;
  }
  // 整数字节不摆小数点；进过位的保留一位，好让 1.2 MB 与 1.9 MB 分得开。
  return unit === 0 ? `${String(value)} ${UNITS[0]}` : `${value.toFixed(1)} ${UNITS[unit]}`;
}

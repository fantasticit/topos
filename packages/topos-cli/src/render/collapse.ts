/**
 * 工具输出的进度累积与**折叠**（design D7）。
 *
 * 两件事在这里合成一处，因为它们说的是同一个矛盾的两半：
 *
 *  - **进度是无节制的自由文本**（一次构建每秒能吐几千行），而活跃区每帧都要重排。
 *    所以呈现的只有"此刻这一行"，其余不进界面状态。
 *  - **可人得知道自己没看到什么。** 只留一行而不说隐藏了多少，与悄悄丢弃无异；
 *    因此这里同时数着行数、并留一段**有界**的近期尾巴供展开。
 *
 * 「有界」是这里唯一不能让步的地方：把全文攒进界面状态，长会话的内存就与输出量
 * 成正比，而那正是静态区/活跃区划分要根除的东西。展开看到的是**最近若干行**，
 * 界面如实这么说；全文在会话日志里，`topos replay` 拿得到。
 *
 * 折叠**纯粹是界面状态**：同一份会话在不同终端宽度下该折叠的位置本就不同，
 * 因此它既不进协议，也不进日志——本文件全是纯函数，一个副作用都没有。
 */

/**
 * 活跃行上进度文本的字符上限。
 *
 * 有上限不是排版偏好：进度是无节制的自由文本，不截断的话活跃区会随命令输出
 * 一起长大，而活跃区是每帧都要重排的那一半。
 */
export const PROGRESS_LIMIT = 96;

/** 展开时最多回看多少行。**有界**，理由见文件头。 */
export const RECENT_LIMIT = 8;

/** 从**尾部**截断：进度的信息量在末尾（入参摘要恰好相反，所以两者方向不同）。 */
function clampTail(text: string): string {
  return text.length <= PROGRESS_LIMIT ? text : `…${text.slice(text.length - PROGRESS_LIMIT + 1)}`;
}

export interface ProgressState {
  /** 最近一条已完成的行。 */
  readonly line: string | undefined;
  /** 尚未换行的残段。 */
  readonly tail: string;
  /**
   * 已完成的行数累计。**缺省视作 0**——只关心"显示哪一行"的调用方不必给。
   * 它是"隐藏了多少行"这句话的唯一来源：数错了，折叠就成了一句猜测。
   */
  readonly lines?: number;
  /** 最近若干行，至多 `RECENT_LIMIT` 条。展开看到的就是它。 */
  readonly recent?: readonly string[];
}

/** 有了行数与近期尾巴的进度状态。归约器存的是它。 */
export interface ProgressFacts extends ProgressState {
  readonly lines: number;
  readonly recent: readonly string[];
}

/**
 * 吃进一段进度增量。
 *
 * **增量不按行到达**——一条命令的输出会在任意位置被切开，因此残段必须单独留着，
 * 不能并进"最近一行"。并进去的话，`一\n` + `二\n` 分两次到达会拼成 `一二`，
 * 而同样两段一次到达则是 `二`；按帧合并恰好会让同一批增量时而分开、时而合并。
 */
export function advanceProgress(current: ProgressState, delta: string): ProgressFacts {
  const parts = `${current.tail}${delta}`.replace(/\r\n?/g, '\n').split('\n');
  const tail = clampTail(parts[parts.length - 1] ?? '');
  const completed = parts
    .slice(0, -1)
    .map((part) => part.trimEnd())
    .filter((part) => part !== '');
  const last = completed[completed.length - 1];
  const recent = [...(current.recent ?? []), ...completed.map(clampTail)].slice(-RECENT_LIMIT);
  return {
    line: last === undefined ? current.line : clampTail(last),
    tail,
    lines: (current.lines ?? 0) + completed.length,
    recent,
  };
}

/** 活跃行上实际显示的那一行：**写了一半的优先**，它才是"此刻正在发生的事"。 */
export function progressText(state: ProgressState): string | undefined {
  return state.tail === '' ? state.line : state.tail;
}

/**
 * 收尾时把没换行的残段并进来。
 *
 * 不并的话，一条**最后一行没有换行符**的命令输出会凭空少一行——而"最后一行"
 * 恰恰常常是那条最要紧的（退出码、错误摘要）。这与活跃期把残段单独留着并不矛盾：
 * 活跃期它还可能继续长，收尾之后它不会了。
 */
export function sealProgress(state: ProgressState): {
  readonly lines: number;
  readonly recent: readonly string[];
} {
  const tail = state.tail.trimEnd();
  const lines = state.lines ?? 0;
  const recent = state.recent ?? [];
  return tail === ''
    ? { lines, recent }
    : { lines: lines + 1, recent: [...recent, tail].slice(-RECENT_LIMIT) };
}

/** 一段被折叠的输出在界面上的形态。 */
export interface CollapsedOutput {
  /** 一行摘要：最近一条完成的行。 */
  readonly summary: string;
  /** 隐藏了多少行。**必须说出来**，否则折叠与丢弃在人眼里没有区别。 */
  readonly hiddenLines: number;
  /** 展开时能看到的行（最近若干条，有界）。 */
  readonly recent: readonly string[];
  /** 留下的行是否只是全部输出的一部分——展开时要如实说明。 */
  readonly truncated: boolean;
}

/**
 * 判断一段工具输出要不要折叠。
 *
 * 返回 `undefined` 表示**没有可折叠的东西**（一行以内），此时界面照原样显示，
 * 不该出现一个"隐藏 0 行"的提示——那是噪音，且会让真的折叠变得不显眼。
 */
export function collapseOutput(facts: {
  readonly lines: number;
  readonly recent: readonly string[];
}): CollapsedOutput | undefined {
  if (facts.lines <= 1) {
    return undefined;
  }
  const summary = facts.recent[facts.recent.length - 1] ?? '';
  return {
    summary,
    hiddenLines: facts.lines - 1,
    recent: facts.recent,
    truncated: facts.lines > facts.recent.length,
  };
}

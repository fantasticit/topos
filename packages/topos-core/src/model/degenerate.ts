/**
 * 退化循环的判定：模型输出的**尾部**是不是同一段内容在原样打转。
 *
 * 用户实测的形态是推理流里「Writing. / Let me write. / Go. / OK.」四句一周期，
 * 无限重复。那一轮既没配输出上限，流一旦开始也没有时长限制，于是运行一直挂着，
 * 直到端点自己的上限——那可能是几万个 token、好几分钟。这种退化与模型有关，
 * 与宿主业务无关，任何模型都可能撞上，所以由运行时来认。
 *
 * **只认逐字节的周期重复**，不做"意思差不多"的模糊匹配：误判的代价是掐掉一次
 * 正常的生成，而逐字节重复几十遍的正文在正常输出里几乎不存在。带计数器的循环
 * （「第 1 步 / 第 2 步……」）认不出来，那一类归输出上限兜底。
 *
 * 判据两条同时成立才算：尾部至少若干字符、且至少若干个完整周期都是同一段内容。
 * 前者挡住"几行相同的分隔线"，后者挡住"一大段内容恰好写了两遍"。
 *
 * **两个通道门槛不同。** 思考过程不会应用户要求去罚抄，逐字节重复几十遍就是退化；
 * 回复正文却可能正是用户要的重复——"把这句话写一百遍"、全零矩阵、几百行相同的
 * 表格行、一长串填充数组。那些内容重试一次还会再命中一次，整次运行就此报错，
 * 所以正文的门槛高得多：只有打转到几千字符、几十个周期才认。
 */
import type { MessageChannel } from '../protocol/events.js';

/** 思考过程：尾部至少这么多字符都在重复才算。实测那一段周期 35 字符，约 60 遍、几百个 token。 */
export const REPETITION_MIN_SPAN = 2_000;
/** 思考过程：至少重复这么多个完整周期。 */
export const REPETITION_MIN_REPEATS = 8;
/** 回复正文的跨度门槛。「罚抄一百遍」约 2.6k 字符，远在其下。 */
export const REPETITION_ANSWER_MIN_SPAN = 8_000;
/** 回复正文的周期数门槛。 */
export const REPETITION_ANSWER_MIN_REPEATS = 32;
/** 认得出的最长周期。再长的"循环"跨度会到几万字符，交给输出上限。 */
export const REPETITION_MAX_PERIOD = 4_000;
/** 每增长这么多字符才重算一次：逐个增量都算的话，长输出上的代价是平方级。 */
export const REPETITION_CHECK_STRIDE = 128;

/** 用尾部这么长的一截去找上一次出现的位置，两次出现的间距就是候选周期。 */
const NEEDLE_LENGTH = 32;
/**
 * 最多试几个候选周期。周期内部自己含重复片段时，最近的那次出现给出的间距比真周期短，
 * 校验不过就再往前找一次。
 */
const MAX_CANDIDATES = 8;

/** 一组判据：跨度与周期数两条同时成立才算。 */
export interface RepetitionThresholds {
  readonly minSpan: number;
  readonly minRepeats: number;
}

const REASONING_THRESHOLDS: RepetitionThresholds = {
  minSpan: REPETITION_MIN_SPAN,
  minRepeats: REPETITION_MIN_REPEATS,
};

const ANSWER_THRESHOLDS: RepetitionThresholds = {
  minSpan: REPETITION_ANSWER_MIN_SPAN,
  minRepeats: REPETITION_ANSWER_MIN_REPEATS,
};

export interface RepetitionLoop {
  /** 周期长度（字符）。 */
  readonly period: number;
  /** 尾部连续出现了几个完整周期。 */
  readonly repeats: number;
}

/** 尾部 `span` 个字符是否以 `period` 为周期：错开一个周期后逐字相同。 */
function isPeriodicTail(text: string, period: number, span: number): boolean {
  const start = text.length - span;
  return text.slice(start + period) === text.slice(start, text.length - period);
}

/** 从尾部往前数，以 `period` 为周期的那一段一共多长。 */
function periodicRunLength(text: string, period: number): number {
  let index = text.length - 1 - period;
  while (index >= 0 && text.charCodeAt(index) === text.charCodeAt(index + period)) {
    index -= 1;
  }
  return text.length - 1 - index;
}

export function findRepetitionLoop(
  text: string,
  thresholds: RepetitionThresholds = REASONING_THRESHOLDS,
): RepetitionLoop | undefined {
  if (text.length < thresholds.minSpan) {
    return undefined;
  }
  const needleAt = text.length - NEEDLE_LENGTH;
  const needle = text.slice(needleAt);
  /*
   * **只在最近一个最长周期的窗口里找。** 在全文上 `lastIndexOf` 找不到时会一路扫到
   * 开头，一条长输出上的检查总代价就成了平方级。
   */
  const floor = Math.max(0, needleAt - REPETITION_MAX_PERIOD);
  const window = text.slice(floor, text.length);
  let from = needleAt - 1 - floor;
  for (let tried = 0; tried < MAX_CANDIDATES && from >= 0; tried += 1) {
    const found = window.lastIndexOf(needle, from);
    if (found < 0) {
      return undefined;
    }
    const period = needleAt - floor - found;
    const span = Math.max(thresholds.minSpan, period * thresholds.minRepeats);
    if (span <= text.length && isPeriodicTail(text, period, span)) {
      return { period, repeats: Math.floor(periodicRunLength(text, period) / period) };
    }
    from = found - 1;
  }
  return undefined;
}

/**
 * 挂在一条流上的守卫：每个通道各记各的上次检查位置，**按步长抽查**。
 *
 * 一次尝试一个：重试的新流从头累积，旧的检查位置对它没有意义。
 */
export interface RepetitionGuard {
  check(channel: MessageChannel, cumulative: string): RepetitionLoop | undefined;
}

export function createRepetitionGuard(): RepetitionGuard {
  const checkedAt = new Map<MessageChannel, number>();
  return {
    check(channel, cumulative) {
      const last = checkedAt.get(channel) ?? 0;
      if (cumulative.length - last < REPETITION_CHECK_STRIDE) {
        return undefined;
      }
      checkedAt.set(channel, cumulative.length);
      return findRepetitionLoop(
        cumulative,
        channel === 'answer' ? ANSWER_THRESHOLDS : REASONING_THRESHOLDS,
      );
    },
  };
}

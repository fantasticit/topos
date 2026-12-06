/**
 * **流式正文的放出节奏。**
 *
 * 模型与宿主送来的文字是成批的（几十到几百字一批），照到就画，屏幕上就一顿一顿整段冒出来，
 * 每批还让整段 Markdown 重解析一次。这里在「已收到」和「已显示」之间放一段缓冲：
 *
 *  - **速度跟着积压走**：每次放出的量按「积压 × 距上次放出的时长 / {@link CATCH_UP_MS}」算，
 *    积压越多放得越快，不会越落越远；积压见底时按速度下限收尾；
 *  - **不在词中间截断**：落在拉丁字母或数字中间时延到这个词的末尾；
 *  - **按渲染耗时退避**：放出间隔取最近渲染耗时的若干倍，夹在 {@link MIN_INTERVAL_MS} 与
 *    {@link MAX_INTERVAL_MS} 之间。正文越长、渲染越贵，放得越稀，不和输入框抢帧。
 *
 * 纯函数，时钟由调用方传入；钩子在 `use-streaming-reveal.ts`。
 */
export const MIN_INTERVAL_MS = 33;
export const MAX_INTERVAL_MS = 400;
export const CATCH_UP_MS = 300;
/** 放出速度的下限（字符/毫秒）：积压见底时按它收尾，不会一个字一个字地拖。 */
const MIN_CHARS_PER_MS = 0.3;
/** 放出间隔是渲染耗时的几倍：留出余量给输入框与滚动。 */
const COST_FACTOR = 4;
/** 渲染耗时的平滑系数：一次偶发的慢帧不该把节奏拉到最慢。 */
const COST_SMOOTHING = 0.3;
/** 延到词尾最多多放几个字：超长的标识符不值得为它整段停住。 */
const WORD_TAIL_LIMIT = 24;

export interface RevealPace {
  /** 已经显示的字符数。 */
  readonly shown: number;
  /** 上一次放出的时刻。 */
  readonly publishedAt: number;
  /** 平滑后的渲染耗时。 */
  readonly cost: number;
}

export function startPace(shown: number, now: number): RevealPace {
  return { shown, publishedAt: now, cost: 0 };
}

export function intervalOf(pace: RevealPace): number {
  return Math.min(MAX_INTERVAL_MS, Math.max(MIN_INTERVAL_MS, pace.cost * COST_FACTOR));
}

/** 记一次渲染耗时（从放出到提交）。 */
export function withRenderCost(pace: RevealPace, cost: number): RevealPace {
  const smoothed = pace.cost === 0 ? cost : pace.cost + (cost - pace.cost) * COST_SMOOTHING;
  return { ...pace, cost: smoothed };
}

const WORD_CHAR = /[\p{Script=Latin}\p{Nd}_]/u;

function wordEnd(text: string, at: number): number {
  let end = at;
  while (
    end < text.length &&
    end - at < WORD_TAIL_LIMIT &&
    WORD_CHAR.test(text.charAt(end - 1)) &&
    WORD_CHAR.test(text.charAt(end))
  ) {
    end += 1;
  }
  return end;
}

/**
 * 这一帧该不该放、放到哪。没到间隔返回原样；到了就按积压放出一截。
 * 目标文本变短或改写了已显示的部分（重放、修订）时直接对齐到目标。
 */
export function stepPace(
  pace: RevealPace,
  target: string,
  shownText: string,
  now: number,
): RevealPace {
  if (!target.startsWith(shownText)) {
    return { ...pace, shown: target.length, publishedAt: now };
  }
  const backlog = target.length - pace.shown;
  const elapsed = now - pace.publishedAt;
  if (backlog <= 0 || elapsed < intervalOf(pace)) {
    return pace;
  }
  const amount = Math.ceil(
    Math.max((backlog * elapsed) / CATCH_UP_MS, elapsed * MIN_CHARS_PER_MS, 1),
  );
  const shown = wordEnd(target, Math.min(target.length, pace.shown + amount));
  return { ...pace, shown, publishedAt: now };
}

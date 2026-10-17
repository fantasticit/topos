/**
 * 个人资料页的**派生那一层**：把 `stats.overview` 折出来的事实排成界面要的形状。
 *
 * 抽成纯函数不是洁癖。这几个数字全是"算错了也很正常"的那一类——热力图的最后一格
 * 是不是今天、当前连续天数与历史最长差在哪儿、token 那一栏该不该出现——而渲染层的
 * 用例只答得出"有没有出现"。判据落在这里，变异检验才咬得住。
 *
 * **一个字的文案都不在这里**：措辞是渲染层的事，这一层只出数字与档位。
 */
import type { CountMap, DayKey, RankEntry, TokenStats } from '@topos/core/observability';
import { dayKeyOf, rankOf, streakEndingOn, totalOf } from '@topos/core/observability';

import { type StatsOverview } from '@/features/diagnostics/model/observability-types.js';

const MS_PER_DAY = 86_400_000;

/**
 * 热力图铺几周。
 *
 * **半年而不是一整年**：设置面板去掉左栏之后只剩约 650px，53 周的格子铺出来接近
 * 800px，只能靠横向滚动看——而一张要横着拖才看得全的热力图，恰好丧失了它唯一的
 * 好处（一眼看出节奏）。
 */
export const HEATMAP_WEEKS = 26;

/** 一格的热度档位。0 是"这天没有活动"，与"活动很少"分开——它俩的含义不一样。 */
export type HeatLevel = 0 | 1 | 2 | 3 | 4;

export interface HeatCell {
  readonly day: DayKey;
  readonly count: number;
  readonly level: HeatLevel;
}

export interface ProfileTokens {
  /** 有记账的运行条数。**它就是"有没有数据"这个问题的答案**。 */
  readonly runs: number;
  /**
   * 起算日（`run.settled` 落地那一刻）。**缺席时界面要如实说不知道**——
   * 一个只说"累计 N"而不说"从某日起算"的数字，会让人以为自己看到了全貌（design D8）。
   */
  readonly since?: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  /** 四项之和。**算出来的，不另存一份**——两份真相迟早对不上。 */
  readonly totalTokens: number;
}

export interface ProfileView {
  readonly workspaces: number;
  /** 用户开的对话数。 */
  readonly conversations: number;
  /** 日志的份数，**含派生运行与成员那些派生会话**。与上一个是两个问题。 */
  readonly sessions: number;
  /**
   * 这次扫描有几份日志**没读出来**。
   *
   * **缺席 = 宿主没报，不是 0**：读不出来的会话被静默跳过，页面上每一个数字都会
   * 因此偏小，而"对话次数与会话总数本来就不等"那句说明正好把它解释了过去。界面据它
   * 把整页数字标成下界（design D8：缺失不许伪装成数值）。
   */
  readonly unreadable?: number;
  readonly turns: number;
  readonly userMessages: number;
  readonly assistantMessages: number;
  readonly currentStreakDays: number;
  readonly longestStreakDays: number;
  readonly longestSessionMs: number;
  readonly toolCalls: number;
  /**
   * **一条 `run.settled` 都没有时整个缺席**（design D8）。
   *
   * 显示 0 是在断言"没烧过"，而事实是"当时没记下来"——这两件事的下一步完全不同，
   * 而屏幕上那个 0 看起来毫无破绽。
   */
  readonly tokens?: ProfileTokens;
  /**
   * **Token 用量那张图**，资料页上唯一那张方格图。
   *
   * 画的是"哪天烧得多"，不是"哪天开过工"——按轮次的那张撤了（一天十轮小问答与
   * 一天跑一次长任务，轮次一样而 token 差两个数量级）。轮次那本账仍在用，
   * 连续天数就是从 `stats.calendar` 算的，只是不再单画一张图。
   */
  readonly tokenHeatmap: readonly HeatCell[];
  readonly tools: readonly RankEntry[];
  /** 插件登记的排行卡，按目录顺序：每张一个标题、一个总数、一张按标签的排行。 */
  readonly metrics: readonly MetricRank[];
  /**
   * 模型排行，**按起过几次运行排**而不是按 token：后者会让一个只跑过一次却撞上
   * 超长上下文的档案窜到第一，而用户问的是"我平时用哪个"。
   */
  readonly models: readonly RankEntry[];
}

/** 一张插件登记的排行卡要的数字（标题原样来自 owner 的登记）。 */
export interface MetricRank {
  readonly group: string;
  readonly title: string;
  readonly count: number;
  readonly entries: readonly RankEntry[];
}

/** 峰值决定档位：满格是**这张图里**最忙的那天，而不是一个拍脑袋的绝对数。 */
function levelOf(count: number, peak: number): HeatLevel {
  if (count <= 0) {
    return 0;
  }
  const ratio = peak <= 0 ? 1 : count / peak;
  if (ratio >= 0.75) {
    return 4;
  }
  if (ratio >= 0.5) {
    return 3;
  }
  if (ratio >= 0.25) {
    return 2;
  }
  return 1;
}

/**
 * 热力图的格子，**最后一格是截止日那天**。
 *
 * 铺反了的整张图会整体错位一段，而它看起来完全正常——每一格都有颜色，只是对不上
 * 任何一天。用例因此钉的是"最后一格是哪天"，不是"一共几格"。
 *
 * ## 定档只看这张图里的那些天
 *
 * 峰值取自**窗口内**的计数，不是整本日历。拿全部历史当分母的话，半年前有过一次
 * 爆肝日的用户此后每一天都被压到第 1 档，整张图看起来像"我几乎没用过"——而且
 * 它每一格都有颜色，没有任何一处看得出算错了。
 */
export function heatmapOf(
  calendar: CountMap,
  endAt: number,
  offsetMinutes: number,
  weeks: number = HEATMAP_WEEKS,
): readonly HeatCell[] {
  const days = weeks * 7;
  const window: { day: DayKey; count: number }[] = [];
  for (let back = days - 1; back >= 0; back -= 1) {
    const day = dayKeyOf(endAt - back * MS_PER_DAY, offsetMinutes);
    window.push({ day, count: calendar[day] ?? 0 });
  }
  const peak = Math.max(0, ...window.map((one) => one.count));
  return window.map((one) => ({ ...one, level: levelOf(one.count, peak) }));
}

/**
 * token 那一栏。**没有记账就整个不给**（design D8）。
 *
 * 判据是 `runs === 0` 而不是"四个数字都是零"：一次真实的运行完全可能四项全零
 * （端点不回传用量），把它读成"没有数据"会让一栏本该出现的东西凭空消失。
 */
export function tokenPanelOf(tokens: TokenStats): ProfileTokens | undefined {
  if (tokens.runs <= 0) {
    return undefined;
  }
  return {
    runs: tokens.runs,
    ...(tokens.since === undefined ? {} : { since: tokens.since }),
    inputTokens: tokens.inputTokens,
    outputTokens: tokens.outputTokens,
    cacheReadTokens: tokens.cacheReadTokens,
    cacheWriteTokens: tokens.cacheWriteTokens,
    totalTokens:
      tokens.inputTokens + tokens.outputTokens + tokens.cacheReadTokens + tokens.cacheWriteTokens,
  };
}

/** 模型分栏 → 排行。取的是 `runs`（起过几次），理由见 `ProfileView.models`。 */
function modelRankOf(models: StatsOverview['stats']['models']): readonly RankEntry[] {
  const counts: Record<string, number> = {};
  for (const [name, stat] of Object.entries(models)) {
    counts[name] = stat.runs;
  }
  return rankOf(counts);
}

/**
 * 一份总览 → 页面要的全部数字。
 *
 * `now` 与 `offsetMinutes` 都是**参数**：读一次 `Date.now()` 或 `Intl` 就等于把
 * 机器状态掺进结果，同一份数据在两台机器上给出不同的连续天数（core 的折叠为同一条
 * 理由把偏移写成了参数）。
 */
export function profileViewOf(
  overview: StatsOverview,
  now: number,
  offsetMinutes: number,
): ProfileView {
  const stats = overview.stats;
  const today = dayKeyOf(now, offsetMinutes);
  const tokens = tokenPanelOf(stats.tokens);
  return {
    workspaces: overview.workspaces,
    conversations: overview.conversations,
    sessions: stats.sessions,
    ...(overview.unreadable === undefined ? {} : { unreadable: overview.unreadable }),
    turns: stats.turns,
    userMessages: stats.messages.user,
    assistantMessages: stats.messages.assistant,
    /*
     * **截止日当天没活动就是 0。** 想"宽限"的话把 `today` 往前挪一天，那是这一层
     * 之上的产品决定；埋进算法之后，这个数字的含义就再也说不清了。
     */
    currentStreakDays: streakEndingOn(Object.keys(stats.calendar), today),
    longestStreakDays: stats.longestStreakDays,
    longestSessionMs: stats.longestSessionMs,
    toolCalls: totalOf(stats.tools),
    ...(tokens === undefined ? {} : { tokens }),
    /*
     * **缺这本账时当空的，不是让整页崩掉。**
     *
     * `tokenCalendar` 是后加的字段，而 `observability-commands.ts` 那边是
     * `stats as SessionStats`——一句类型断言，宿主实际回什么它管不着。旧版宿主、
     * 手工造的数据都可能没有这一格，而 `heatmapOf` 会去 `calendar[day]` 取值，
     * 拿 `undefined` 当对象读就是当场抛，**整个资料页一起白屏**（实测撞到过：
     * 连旁边那张轮次图都不见了）。
     *
     * 空账折出来是一整张零格的图——那正好是实话："这段时间没有用量记录"。
     */
    tokenHeatmap: heatmapOf(stats.tokenCalendar ?? {}, now, offsetMinutes),
    tools: rankOf(stats.tools),
    metrics: (overview.metrics ?? []).map((panel) => ({
      group: `${panel.pluginId}:${panel.key}`,
      title: panel.title,
      count: panel.count,
      entries: rankOf(panel.labels),
    })),
    models: modelRankOf(stats.models),
  };
}

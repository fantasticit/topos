/**
 * 个人资料页的**派生那一层**。
 *
 * 抽成纯函数再测，不是为了好看：这几个数字全是"算错了也很正常"的那一类
 * （连续天数、起算日、热力图的哪一格是今天），而渲染层的用例只能断言"有没有出现"。
 * 判据落在这里，变异检验才咬得住。
 */
import { describe, expect, it } from 'vitest';

import type { SessionStats } from '@topos/core/observability';
import { emptyStats } from '@topos/core/observability';

import { type StatsOverview } from '@/features/diagnostics/model/observability-types.js';
import { HEATMAP_WEEKS, profileViewOf } from '@/features/diagnostics/model/profile-stats.js';

/** 2026-08-18 10:00 UTC。日界按 UTC 切（偏移 0），与 core 的折叠同一条约定。 */
const NOW = Date.UTC(2026, 7, 18, 10);
const DAY = 86_400_000;

function overviewOf(patch: Partial<SessionStats>, counts?: Partial<StatsOverview>): StatsOverview {
  return {
    workspaces: 1,
    conversations: 4,
    ...counts,
    stats: { ...emptyStats(), ...patch },
  };
}

describe('个人资料页的派生', () => {
  /**
   * **D8**：`run.settled` 落地之前的运行，token 永久缺失。一条记账都没有时那一栏
   * 整个不出现——显示 0 是在断言"没烧过"，而事实是"不知道"。
   */
  it('一条记账都没有时，token 那一栏整个缺席，不是一堆 0', () => {
    const view = profileViewOf(overviewOf({}), NOW, 0);

    expect(view.tokens).toBeUndefined();
  });

  it('有记账时给出起算日与四项分栏，总数是四项之和', () => {
    const since = Date.UTC(2026, 7, 10);
    const view = profileViewOf(
      overviewOf({
        tokens: {
          runs: 3,
          inputTokens: 1000,
          outputTokens: 200,
          cacheReadTokens: 30,
          cacheWriteTokens: 4,
          since,
        },
      }),
      NOW,
      0,
    );

    expect(view.tokens).toEqual({
      runs: 3,
      since,
      inputTokens: 1000,
      outputTokens: 200,
      cacheReadTokens: 30,
      cacheWriteTokens: 4,
      totalTokens: 1234,
    });
  });

  /**
   * 记了账却没有起算日（`run.settled` 没带 `at`）时，那一栏**照样出现**但起算日缺席。
   * 把它和"一条都没有"混成同一档，会让一份真实存在的用量凭空消失。
   */
  it('记了账但没有起算日时，那一栏仍在，只是起算日缺席', () => {
    const view = profileViewOf(
      overviewOf({
        tokens: {
          runs: 1,
          inputTokens: 7,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      }),
      NOW,
      0,
    );

    expect([view.tokens?.totalTokens, view.tokens?.since]).toEqual([7, undefined]);
  });

  /**
   * **当前连续天数与历史最长是两个数字。** 截止日当天没活动即为 0——「今天还没过完
   * 不该算断」是一个产品决定，不是日历事实，埋进算法之后这个数字的含义就说不清了。
   */
  it('当前连续天数看截止日那天，与历史最长分开算', () => {
    const view = profileViewOf(
      overviewOf({
        calendar: { '2026-08-14': 1, '2026-08-15': 2, '2026-08-16': 1 },
        longestStreakDays: 3,
      }),
      NOW,
      0,
    );

    expect([view.currentStreakDays, view.longestStreakDays]).toEqual([0, 3]);
  });

  it('截止日当天有活动时，连续天数一直数到断档为止', () => {
    const view = profileViewOf(
      overviewOf({
        calendar: { '2026-08-15': 1, '2026-08-17': 2, '2026-08-18': 1 },
        // 刻意与当前连续天数不同：两个数字相等的话，"把它俩合成一个"这个变异杀不死。
        longestStreakDays: 5,
      }),
      NOW,
      0,
    );

    expect(view.currentStreakDays).toBe(2);
  });

  /**
   * 热力图**最后一格是截止日那天**。铺反了的话整张图会整体错位一段，而它看起来
   * 完全正常——每一格都有颜色，只是对不上任何一天。
   */
  it('热力图铺满固定天数，最后一格是截止日，计数落在对应那天', () => {
    const view = profileViewOf(
      overviewOf({ tokenCalendar: { '2026-08-18': 5, '2026-08-12': 2 } }),
      NOW,
      0,
    );

    const cells = view.tokenHeatmap;
    expect(cells).toHaveLength(HEATMAP_WEEKS * 7);
    expect(cells.at(-1)).toEqual({ day: '2026-08-18', count: 5, level: 4 });
    expect(cells.at(-7)).toEqual({ day: '2026-08-12', count: 2, level: 2 });
    expect(cells.at(-2)?.count).toBe(0);
  });

  /**
   * **定档的分母是这张图里的峰值，不是全部历史。**
   *
   * 半年前有过一次爆肝日的用户，此后每一天都会被那个数压到第 1 档，整张
   * 热力图看起来像"我几乎没用过"——而"一眼看出节奏"正是它唯一的用处。
   */
  it('窗口之外的峰值不参与定档', () => {
    const inside = { '2026-08-18': 10, '2026-08-17': 5 };
    // 26 周窗口往回只到 2026-02 上旬，这一天远在窗口之外。
    const withOldPeak = { ...inside, '2025-01-01': 1000 };

    const near = profileViewOf(overviewOf({ tokenCalendar: inside }), NOW, 0);
    const far = profileViewOf(overviewOf({ tokenCalendar: withOldPeak }), NOW, 0);

    expect(far.tokenHeatmap.map((cell) => cell.level)).toEqual(
      near.tokenHeatmap.map((cell) => cell.level),
    );
    // 具体档位也钉住：窗口内峰值是 10，5 恰好落在半档上。
    expect([far.tokenHeatmap.at(-1)?.level, far.tokenHeatmap.at(-2)?.level]).toEqual([4, 3]);
  });

  it('没有任何活动时热力图仍然铺满，每一格都是零档', () => {
    const view = profileViewOf(overviewOf({}), NOW, 0);

    expect(view.tokenHeatmap.filter((cell) => cell.level !== 0)).toEqual([]);
  });

  it('日界跟着调用方给的时区偏移走，不读本机时区', () => {
    // NOW 是 08-18 10:00 UTC；偏移 -720 分钟（西十二区）时它还是 08-17。
    const view = profileViewOf(overviewOf({}), NOW, -720);

    expect(view.tokenHeatmap.at(-1)?.day).toBe('2026-08-17');
  });

  /**
   * 「已探索几个技能」是键数，「调用总数」是值之和——**同一份事实的两个问题**，
   * 不各存一份。合成一个数字的话，用户看到的"技能 12"说不清是哪一个。
   */
  it('技能的已探索数与调用总数来自同一张表', () => {
    const view = profileViewOf(
      overviewOf({
        skills: { 'systematic-debugging': 4, dataviz: 1 },
        tools: { Bash: 9, Read: 3 },
      }),
      NOW,
      0,
    );

    expect([view.skillsExplored, view.skillCalls, view.toolCalls]).toEqual([2, 5, 12]);
  });

  it('排行按次数降序，同次数按名字升序', () => {
    const view = profileViewOf(overviewOf({ tools: { Read: 1, Bash: 9, Write: 1 } }), NOW, 0);

    expect(view.tools.map((entry) => entry.name)).toEqual(['Bash', 'Read', 'Write']);
  });

  /**
   * **模型排行按"起过几次运行"排**，不按 token：后者在一个只跑过一次却撞上超长
   * 上下文的档案上会窜到第一，而用户问的是"我平时用哪个"。
   */
  it('模型排行按起过的运行次数排', () => {
    const view = profileViewOf(
      overviewOf({
        models: {
          'fast-one': {
            model: 'fast-one',
            runs: 9,
            settledRuns: 9,
            inputTokens: 10,
            outputTokens: 1,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
          'big-one': {
            model: 'big-one',
            runs: 2,
            settledRuns: 2,
            inputTokens: 9_000_000,
            outputTokens: 1,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
        },
      }),
      NOW,
      0,
    );

    expect(view.models.map((entry) => [entry.name, entry.count])).toEqual([
      ['fast-one', 9],
      ['big-one', 2],
    ]);
  });

  /**
   * **「我聊过多少次」与「日志里一共几份」是两个数字。** 后者含子代理与成员那些
   * 派生会话——它们一样烧了 token，但用户从来没开过它们。
   */
  it('对话次数与会话总数分开报', () => {
    const view = profileViewOf(overviewOf({ sessions: 11 }, { conversations: 4 }), NOW, 0);

    expect([view.conversations, view.sessions]).toEqual([4, 11]);
  });

  /**
   * **「读不出来的那几份」要一路带到界面**（design D8 的同一条精神）。
   *
   * 遍历时读不出来的会话是被静默跳过的，于是「对话次数 16」而「会话总数 9」——而资料页
   * 的说明文字正好会告诉用户这两个数字本来就该不等，真正的数据缺失被一句合理的解释
   * 盖住了。token、热力图、连续天数同时全部偏小，屏幕上没有一处看得出来。
   *
   * **没给与 0 份是两件事**：老宿主根本不报这个字段，那时说不出"全读到了"。
   */
  it('读不出来的份数原样带到界面层，宿主没给就是不知道', () => {
    const reported = profileViewOf(overviewOf({}, { unreadable: 3 }), NOW, 0);
    const silent = profileViewOf(overviewOf({}), NOW, 0);

    expect([reported.unreadable, silent.unreadable]).toEqual([3, undefined]);
  });

  it('最长单次会话时长原样带出来', () => {
    const view = profileViewOf(overviewOf({ longestSessionMs: 3 * DAY }), NOW, 0);

    expect(view.longestSessionMs).toBe(3 * DAY);
  });
});

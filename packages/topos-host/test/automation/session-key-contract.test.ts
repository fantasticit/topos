/**
 * **两个包各拿着半个格式，而它们说的是同一对坐标。**
 *
 * 一次触发在盘上留下两样东西：
 *
 *  - 一条运行记录，键是幂等键 `idempotencyKeyOf(taskId, windowStart)`
 *    ——住在 `@topos/plugin-automation`；
 *  - 一条会话，标识是 `automationSessionIdOf(taskId, windowStart)`
 *    ——住在 `@topos/host` 的 `automation/dispatch.ts`。
 *
 * 导出诊断信息那条路要把前者接回后者：`windowStartOfKey` 把窗口起点从键里取回来，
 * 再拼出会话标识（`diagnostics/bundle.ts` 的 `sessionRefOfRun`）。**搬家之后这两个
 * 格式分属两个包、两条版本线**，而在这份用例之前，全仓没有任何一处把它们对着验。
 *
 * ## 坏掉的时候不报错
 *
 * 任何一侧改了编码（多一段、换个分隔符、把毫秒换成秒），两边都照样编译、各自的用例
 * 也照样全绿——症状只是**导出的包里少了会话**，而排障的人拿到的是一份看起来完整、
 * 实际上把最要紧的那一半悄悄漏掉的诊断包。
 *
 * ## 断的是"喂同一对坐标，两边反解得回同一对"
 *
 * 不是"两个字符串长得像"：它们本来就不该长得一样（一个给 `EventStore` 当幂等键，
 * 一个给会话当标识）。判据是**信息量守恒**——同一个 `(taskId, windowStart)` 进去，
 * 两边各自反解出来的必须还是它。
 */
import { describe, expect, it } from 'vitest';

import { idempotencyKeyOf, windowStartOfKey } from '@topos/plugin-automation';

import {
  automationRefOfSessionId,
  automationSessionIdOf,
} from '@topos/plugin-automation/node/dispatch';

/** 2026-09-01 09:00 Asia/Shanghai。**取一个真窗口起点**，不是 0 或 1。 */
const WINDOW_START = 1_788_224_400_000;

/**
 * 标识里带 `-`（`assertId` 放行字母数字与 `. _ -`）。**这是最容易切错的那一种**：
 * 从左边数第二段会把 `daily-report` 切成 `daily`。
 */
const TASK_IDS = ['daily-report', 'a', 'x.y_z-1', 'my-1'] as const;

describe('幂等键与会话标识：两个包，同一对坐标', () => {
  it('同一对坐标喂两边，两边都反解得回来', () => {
    for (const taskId of TASK_IDS) {
      const key = idempotencyKeyOf(taskId, WINDOW_START);
      const sessionId = automationSessionIdOf(taskId, WINDOW_START);

      expect([taskId, windowStartOfKey(key)]).toEqual([taskId, WINDOW_START]);
      expect(automationRefOfSessionId(sessionId)).toEqual({
        taskId,
        windowStartEpochMs: WINDOW_START,
      });
    }
  });

  /**
   * **这一条是产线那条路的形状**（`diagnostics/bundle.ts` 的 `sessionRefOfRun`）：
   * 从一条运行记录的键出发，走到那次触发开出来的会话标识。少了它，前一条即便全绿，
   * "把记录接回会话"这件事本身仍然可以断在中间。
   */
  it('从幂等键出发拼得出会话标识，且拼出来的那一条认得回同一条任务', () => {
    const key = idempotencyKeyOf('daily-report', WINDOW_START);

    const start = windowStartOfKey(key);
    expect(start).toBe(WINDOW_START);
    expect(automationRefOfSessionId(automationSessionIdOf('daily-report', start ?? -1))).toEqual({
      taskId: 'daily-report',
      windowStartEpochMs: WINDOW_START,
    });
  });

  /**
   * **窗口起点是毫秒，两边同一个数量级。**
   *
   * 一侧换成秒是这条契约最安静的坏法：两边都还是"一串数字"，反解也都成功，只是指
   * 向了 1970 年附近的另一个时刻。所以除了反解，还要断两边末段那串数字**逐字相同**。
   */
  it('两边编的是同一个数，不是同一个数量级的两个数', () => {
    const key = idempotencyKeyOf('daily-report', WINDOW_START);
    const sessionId = automationSessionIdOf('daily-report', WINDOW_START);

    const tailOf = (value: string): string => value.slice(value.lastIndexOf(String(WINDOW_START)));
    expect(tailOf(key)).toBe(String(WINDOW_START));
    expect(tailOf(sessionId)).toBe(String(WINDOW_START));
  });

  /**
   * **认不出来的一律 `undefined`，两边同一条规矩。**
   *
   * 用户完全可以手工开一条就叫 `auto-x-1` 的会话；而返回 0 的话，下游会拿它拼出
   * 一条根本不存在的会话标识，包里于是多一条"读不出来"的说明，指向一个从来没有过
   * 的东西——**一句凭空的坏消息比缺席难查得多**。
   */
  it('两边都不拿 0 顶替"认不出来"', () => {
    expect(windowStartOfKey('随便一串东西')).toBeUndefined();
    expect(windowStartOfKey(`${idempotencyKeyOf('x', 1)}尾巴不是数字`)).toBeUndefined();
    expect(automationRefOfSessionId('随便一串东西')).toBeUndefined();
    expect(automationRefOfSessionId('auto-x-不是数字')).toBeUndefined();
  });
});

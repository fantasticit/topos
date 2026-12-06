/**
 * 触发形态：**闭集（`AUTOMATION_TRIGGER_KINDS`）与联合（`ScheduleTrigger`）之间的双向绑定**。
 *
 * ## 为什么这一份用例大半是类型层的
 *
 * 联合是**纯类型**，运行期一个字节都不剩——没有任何办法在运行期把它枚举出来，因此
 * "联合里有几档"这个问题只有编译器答得了。硬凑一份运行期名单来对比，得到的是**第三份
 * 名单**：它与前两份一起漂，而漂开的那一刻同样没有一处报错。
 *
 * 所以这里的判据分两层，各守各的一半：
 *
 *  - **类型层**（`expectTypeOf`，由 `tsc --noEmit -p tsconfig.json` 兑现，本包的
 *    `tsconfig.json` 把 `test` 也 include 了）：两边一档不多、一档不少；
 *  - **运行期**：闭集里的每一档**真的过得了校验那道门**，不在闭集里的当场被拒。
 *    这一层守的是"闭集不只是一张摆着好看的表，它就是那道门本身"。
 *
 * ## 单向绑定会漏成什么样
 *
 * 往 `ScheduleTrigger` 加第四个变体而闭集停在三档，**全仓零编译错误**，而运行期一路歪
 * 到底：`readOneOf` 当场拒 → 模型写不出这个形态；界面那三个选项里也没有它；即便盘上
 * 有一份手工写进去的文档，回执会把它说成"每天"。三处各自都"正常工作"。
 */
import { describe, expect, expectTypeOf, it } from 'vitest';

import {
  AUTOMATION_TRIGGER_KINDS,
  invalidTask,
  isAutomationError,
  taskFrom,
  type ScheduleTrigger,
} from '@/index.js';

/** 2026-09-01 09:00 Asia/Shanghai。取哪个瞬间无关紧要，取一个确定的即可。 */
const T0 = 1_788_224_400_000;
const FALLBACK_TZ = 'UTC';

type AutomationTriggerKind = (typeof AUTOMATION_TRIGGER_KINDS)[number];

/**
 * 每一档来一个真样本。
 *
 * **值的类型是 `Extract<…>` 而不是 `ScheduleTrigger`**：键与值必须是同一档，把 `once`
 * 那一格填成一个 calendar 触发会红。而键是映射类型，闭集加一档、这里不跟上也会红——
 * 于是这张表不会悄悄退化成"只测了 calendar"。
 */
const SAMPLES: { readonly [K in AutomationTriggerKind]: Extract<ScheduleTrigger, { kind: K }> } = {
  calendar: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
  interval: { kind: 'interval', every: 30, unit: 'minutes', anchorEpochMs: T0 },
  once: { kind: 'once', atEpochMs: T0 },
  webhook: { kind: 'webhook' },
};

const parse = (trigger: unknown) =>
  taskFrom(
    'daily-report',
    { name: '每日晨报', prompt: '汇总昨天的进展。', trigger },
    { fail: invalidTask('daily-report'), defaultTimeZone: FALLBACK_TZ },
  );

const codeOf = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    return isAutomationError(error) ? error.code : `不是定时任务的错：${String(error)}`;
  }
  return '没有抛错';
};

describe('闭集与联合：两个方向都焊住', () => {
  /**
   * **这一条是编译期的**，运行起来它什么都不做。红在 `tsc` 里，不红在这份报告里
   * ——`test` 目录同在 `tsconfig.json` 的 `include` 中，所以它真的会被检查。
   */
  it('一档不多、一档不少：闭集就是联合上那个判别键的全部取值', () => {
    expectTypeOf<ScheduleTrigger['kind']>().toEqualTypeOf<AutomationTriggerKind>();
    expectTypeOf<AutomationTriggerKind>().toEqualTypeOf<ScheduleTrigger['kind']>();
  });

  it('闭集里没有重名，且样本表与它逐档对齐', () => {
    expect(new Set(AUTOMATION_TRIGGER_KINDS).size).toBe(AUTOMATION_TRIGGER_KINDS.length);
    expect(Object.keys(SAMPLES).sort()).toStrictEqual([...AUTOMATION_TRIGGER_KINDS].sort());
  });
});

describe('闭集就是那道门本身', () => {
  /**
   * 闭集少一档的后果**不是**"少了个选项"，是那一档的任务**存不进去也读不回来**，
   * 而错误消息会把它说成用户填错了「触发方式」。所以判据落在"每一档都真的进得来"。
   */
  it('闭集里的每一档都过得了校验，且读回来还是同一档', () => {
    for (const kind of AUTOMATION_TRIGGER_KINDS) {
      expect(parse(SAMPLES[kind]).trigger).toStrictEqual(SAMPLES[kind]);
    }
  });

  it('不在闭集里的那一档当场被拒，而不是退回某个缺省', () => {
    expect(codeOf(() => parse({ kind: 'cron', expression: '0 9 * * *' }))).toBe(
      'AUTOMATION_TASK_INVALID',
    );
  });
});

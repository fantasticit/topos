/**
 * **夏令时那两条裁决只有一份实现，而且是插件包那一份。**
 *
 * 界面这一侧从前把 `resolveLocalDateTime` 整个重写了一遍（`automation-time.ts` 的
 * `resolveLocalEpochMs` + `offsetAt` + `findTransition`），文件头自陈"两处的语义必须
 * 一字不差"。**类型漂了编译器说得上话，行为漂了没有任何一处会响**：现象是界面上写着
 * 九点半、实际在别的钟点跑，屏幕、日志、文件三处各自都"对"。
 *
 * ## 为什么光有"算得对"那两条还不够
 *
 * `automation-draft.test.ts` 里那两条夏令时用例咬的是绝对时刻常量，它们杀得死**算错**，
 * 杀不死**又抄了一份算得一样的**——而后者正是要防的东西（双真相来源，下一次只改一处）。
 * 结构类型下抄一份仍然处处可换，编译器永远不红，这与 `design §12.6` 对 `SummonRef`
 * 那条裁决踩到的是同一块石头。
 *
 * 因此判据挪到**同一性**这一层：把插件包那个函数换掉，草稿交出来的绝对时刻必须跟着换。
 * 界面另抄一份的话，这条当场红。
 */
import { describe, expect, it, vi } from 'vitest';

/** 一个不可能被算出来的值：任何一条自己算的路径都到不了这里。 */
const SENTINEL = 4_102_444_800_123;

vi.mock('@topos/plugin-automation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@topos/plugin-automation')>();
  return {
    ...actual,
    resolveLocalDateTime: () => ({ kind: 'exact', epochMs: SENTINEL, discardedEpochMs: null }),
  };
});

const { automationTaskOf, emptyAutomationDraft } =
  await import('@topos/plugin-automation/surface/model/automation-draft.js');

describe('本地时刻 → 绝对时刻只有一份实现', () => {
  it('单次那一档的落点来自插件包的 resolveLocalDateTime', () => {
    const task = automationTaskOf(
      {
        ...emptyAutomationDraft('America/Los_Angeles'),
        name: '每日晨报',
        prompt: '汇总昨天的构建失败并给出结论。',
        triggerKind: 'once',
        onceDate: '2026-03-08',
        hour: '2',
        minute: '30',
      },
      Date.UTC(2026, 0, 1),
    );

    expect(task?.trigger).toEqual({ kind: 'once', atEpochMs: SENTINEL });
  });
});

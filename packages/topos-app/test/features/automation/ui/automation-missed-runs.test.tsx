/**
 * **「应用未运行期间错过了几次」这一格。**
 *
 * 后台服务跟着桌面应用生死，因此有一段时间是没有任何东西在执行定时任务的。宿主把
 * 那段空白里错过的触发推导出来（`automation/missed.ts`），界面负责把它说出来——
 * 而这一格有四条只要写错一处就会说谎的规矩：
 *
 *  1. **整格缺席 ≠ `count: 0`。** 缺席的意思是"这一格答不出来"（说不出空白区间的
 *     起点），`0` 的意思是"一次都没错过"。把前者画成后者，是给用户一句凭空的好消息。
 *  2. **`truncated` 为真时报的是下界**（"至少 N 次"）。少了这一档，一次长停机会得到
 *     一个看着精确、其实封顶的数字，而屏幕上没有任何一处说得出它是封顶的。
 *  3. **`latestEpochMs` 缺席时不许拿 0 顶上**——0 是 1970 年，摆出来是一句自信的假话。
 *  4. **`count: 0` 时什么都不摆**："错过 0 次"是噪音，不是信息。
 *
 * 断言一律落在**结构**上（`data-*` 与 `missedRunsNoticeOf` 交出来的那几格），
 * 不落在那句中文长什么样（`topos/no-presentation-assertion`）——唯一的例外是
 * "文本里不许出现 1970"，那断的不是措辞，是一个错误的事实。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { asAutomationTasks } from '@/features/automation/data/automation-commands.js';
import {
  emptyAutomationDraft,
  type AutomationDraft,
} from '@/features/automation/model/automation-draft.js';
import {
  emptyAutomation,
  missedRunsNoticeOf,
  type AutomationMissedRuns,
  type AutomationPort,
  type AutomationTaskView,
} from '@/features/automation/model/automation-view.js';
import { AutomationEditor } from '@/features/automation/ui/AutomationEditor.js';
import { AutomationPane } from '@/features/automation/ui/AutomationPane.js';

afterEach(cleanup);

/** 2026-08-27 09:00Z。用例一律钉 UTC，免得同一份断言在两台机器上是两个含义。 */
const AUG27_0900Z = Date.UTC(2026, 7, 27, 9, 0);
const SEP1_0900Z = Date.UTC(2026, 8, 1, 9, 0);

function taskWith(missedRuns?: AutomationMissedRuns): AutomationTaskView {
  return {
    taskId: 'daily-report',
    name: '每日晨报',
    enabled: true,
    timeZone: 'UTC',
    trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
    nextRun: { state: 'scheduled', atEpochMs: SEP1_0900Z },
    approvedMode: 'read-only',
    ...(missedRuns === undefined ? {} : { missedRuns }),
  };
}

function port(task: AutomationTaskView): AutomationPort {
  return {
    ...emptyAutomation(),
    service: { state: 'running', detail: '后台服务运行正常。' },
    tasks: [task],
  };
}

const missedBlocks = (root: ParentNode): readonly Element[] => [
  ...root.querySelectorAll('[data-automation-missed]'),
];

const boundOf = (root: ParentNode): string | null =>
  missedBlocks(root)[0]?.getAttribute('data-automation-missed') ?? null;

const countOf = (root: ParentNode): string | null =>
  missedBlocks(root)[0]?.getAttribute('data-automation-missed-count') ?? null;

describe('列表上那一格：缺席 / 零次 / N 次 / 至少 N 次，四种呈现互相分得开', () => {
  /**
   * **缺席是"答不出来"，不是"一次都没错过"。**
   *
   * 宿主在拿不到心跳（说不出空白区间起点）时整格不给。此时画一句"错过 0 次"是凭空
   * 的好消息；而这里要求的是**什么都不显示**——不知道的事就别说。
   */
  it('宿主没给这一格时，这一块整个不出现', () => {
    const view = render(<AutomationPane automation={port(taskWith())} />);

    expect(missedBlocks(view.container).length).toBe(0);
  });

  it('一次都没错过时不出现——"错过 0 次"是噪音不是信息', () => {
    const view = render(
      <AutomationPane
        automation={port(taskWith({ sinceEpochMs: AUG27_0900Z, count: 0, truncated: false }))}
      />,
    );

    expect(missedBlocks(view.container).length).toBe(0);
  });

  it('错过了几次时出现，且报的是确切次数', () => {
    const view = render(
      <AutomationPane
        automation={port(
          taskWith({
            sinceEpochMs: AUG27_0900Z,
            count: 3,
            latestEpochMs: AUG27_0900Z,
            truncated: false,
          }),
        )}
      />,
    );

    expect(boundOf(view.container)).toBe('exact');
    expect(countOf(view.container)).toBe('3');
  });

  /**
   * **枚举被截断时报的是下界。** 同样的 `count`，截断与否在屏幕上必须是两种说法：
   * 前者是"至少这么多"，后者是"就这么多"。合成一种的那一刻，一次长停机得到的是
   * 一个封顶的数字，而没有任何一处说得出它是封顶的。
   */
  it('枚举被截断时报的是下界，不是确数', () => {
    const view = render(
      <AutomationPane
        automation={port(
          taskWith({
            sinceEpochMs: AUG27_0900Z,
            count: 3,
            latestEpochMs: AUG27_0900Z,
            truncated: true,
          }),
        )}
      />,
    );

    expect(boundOf(view.container)).toBe('at-least');
    expect(countOf(view.container)).toBe('3');
  });

  it('抽屉里同样看得到这一格——详情不该比卡片知道得少', async () => {
    const view = render(
      <AutomationPane
        automation={port(
          taskWith({
            sinceEpochMs: AUG27_0900Z,
            count: 2,
            latestEpochMs: AUG27_0900Z,
            truncated: false,
          }),
        )}
      />,
    );

    await userEvent.click(
      view.container.querySelector('[data-automation-details]') as unknown as HTMLElement,
    );

    // 卡片一块、抽屉一块：两处都说得出这件事。
    expect(missedBlocks(document.body).length).toBe(2);
  });
});

describe('那一格里的时刻：说不出来就不说，不拿 0 顶上', () => {
  /** 0 是 1970 年。把它显示出来是一句自信的假话，比什么都不说糟得多。 */
  it('最近那个时刻缺席时，这一格里没有时刻，更没有 1970', () => {
    const missed: AutomationMissedRuns = { sinceEpochMs: AUG27_0900Z, count: 2, truncated: false };

    const notice = missedRunsNoticeOf(missed, 'UTC');

    expect(notice?.latestStamp ?? null).toBeNull();
    const view = render(<AutomationPane automation={port(taskWith(missed))} />);
    expect(missedBlocks(view.container)[0]?.textContent?.includes('1970')).toBe(false);
  });

  /**
   * **按任务自己的时区解释**，不按跑这段代码的机器——与「下一次」那一格同一条规矩。
   * 写死本机时区的实现在这条上会红。
   */
  it('有时刻时按这条任务自己的时区显示', () => {
    const missed: AutomationMissedRuns = {
      sinceEpochMs: AUG27_0900Z,
      count: 1,
      latestEpochMs: AUG27_0900Z,
      truncated: false,
    };

    expect(missedRunsNoticeOf(missed, 'UTC')?.latestStamp).toBe('2026-08-27 09:00');
    expect(missedRunsNoticeOf(missed, 'Asia/Shanghai')?.latestStamp).toBe('2026-08-27 17:00');
  });
});

describe('取数那一层：这一格是宿主给的，认不出就整格不给', () => {
  const rowWith = (missedRuns: unknown): unknown => ({
    task: {
      taskId: 'daily-report',
      name: '每日晨报',
      enabled: true,
      timeZone: 'UTC',
      approvedMode: 'read-only',
      trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
    },
    nextRun: { state: 'scheduled', atEpochMs: SEP1_0900Z },
    missedRuns,
  });

  it('宿主给了就原样收下这四格', () => {
    const [task] = asAutomationTasks([
      rowWith({
        sinceEpochMs: AUG27_0900Z,
        count: 4,
        latestEpochMs: AUG27_0900Z,
        truncated: true,
      }),
    ]);

    expect(task?.missedRuns).toEqual({
      sinceEpochMs: AUG27_0900Z,
      count: 4,
      latestEpochMs: AUG27_0900Z,
      truncated: true,
    });
  });

  /** 老宿主不回这个字段。**那不是零次**，是这一格答不出来。 */
  it('宿主没给这一格时它是缺席的，不是一个 0', () => {
    const [task] = asAutomationTasks([rowWith(undefined)]);

    expect(task?.missedRuns).toBeUndefined();
  });

  it('形状对不上时同样是缺席，不猜一个次数出来', () => {
    const [task] = asAutomationTasks([rowWith({ count: '好几次', truncated: true })]);

    expect(task?.missedRuns).toBeUndefined();
  });

  /** `latestEpochMs` 只在宿主真给了一个数时才带上——这一格的缺席同样有含义。 */
  it('最近那个时刻宿主没给时，这一格不补一个 0 进来', () => {
    const [task] = asAutomationTasks([
      rowWith({ sinceEpochMs: AUG27_0900Z, count: 2, truncated: false }),
    ]);

    expect(task?.missedRuns?.latestEpochMs).toBeUndefined();
  });
});

describe('编辑页：执行时机在建任务的时候就说清楚', () => {
  function mount(): ReturnType<typeof render> {
    function Harness() {
      const [draft, setDraft] = useState<AutomationDraft>(emptyAutomationDraft('UTC'));
      return (
        <AutomationEditor
          value={draft}
          workspaces={[]}
          models={[]}
          skills={[]}
          summons={[]}
          timeZones={['UTC']}
          now={() => SEP1_0900Z}
          onConfigureModel={vi.fn()}
          onManageSkills={vi.fn()}
          onChange={setDraft}
          onSubmit={vi.fn()}
        />
      );
    }
    return render(<Harness />);
  }

  /**
   * 人在建 / 改一条任务时就要读到这张契约，而不是等它没跑才发现。判据落在
   * **那一段在不在**，不落在它写的是哪几个字。
   */
  it('编辑页上有说明执行时机的那一段', () => {
    const view = mount();

    expect(view.container.querySelector('[data-automation-lifecycle]')).not.toBeNull();
  });
});

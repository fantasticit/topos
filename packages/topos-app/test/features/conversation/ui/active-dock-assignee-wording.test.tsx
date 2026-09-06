/**
 * **这条用例才是「后台」措辞漂移那次 review finding 真正的靶子。**
 *
 * `TaskListCard`（转录卡片）与 `ActiveDock`（活跃条目浮坞）此前各自摆了一份
 * `assignee === 'job'` 的标签，值不一样（"后台作业" vs "后台"）——同一件事两个地方
 * 说不同的词。修法是把那张表提升到 `process-names.ts` 的 `ASSIGNEE_LABELS`，
 * 两处都从那里 import。这条用例把"两处渲染出来的词必须一致"钉在渲染结果上，
 * 不是靠"两处 import 同一个符号"这种源码层面的巧合去担保——import 同一个符号
 * 之后如果某一处又在外面拼字符串（比如加个后缀），渲染结果照样能漂移，
 * 只有真的对拍两边的 DOM 输出才堵得住这条路。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { ActiveDock } from '@/features/conversation/ui/activity/ActiveDock.js';
import { TaskListCard } from '@/features/conversation/ui/transcript/TaskListCard.js';

afterEach(cleanup);

const jobTask: GuiRow = {
  id: 'task-job',
  kind: 'task',
  seq: 1,
  frozen: false,
  preview: '巡检日志',
  status: 'in_progress',
  assignee: 'job',
};

describe('后台作业的标签，卡片与面板说同一个词', () => {
  it('TaskListCard 的标签文案与 ActiveDock 的徽章文案逐字相同', () => {
    /*
     * 视口必须宽于 `ActiveDock` 的折叠断点（`NARROW_BREAKPOINT_PX`），否则面板会
     * 折叠成只有计数的徽章，`[data-dock-row-badge]` 压根不在 DOM 里——那不是这条
     * 用例要测的东西（折叠断点有它自己的用例，见 `active-dock-panel.test.tsx`）。
     */
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: 1600,
    });
    const { unmount } = render(<TaskListCard rows={[jobTask]} />);
    const cardLabel = document.querySelector(
      '[data-task="task-job"] [data-tone="teal"]',
    )?.textContent;
    unmount();

    render(<ActiveDock rows={[jobTask]} />);
    const dockLabel = document.querySelector('[data-dock-row-badge]')?.textContent;

    expect(cardLabel).toBeTruthy();
    expect(dockLabel).toBe(cardLabel);
  });
});

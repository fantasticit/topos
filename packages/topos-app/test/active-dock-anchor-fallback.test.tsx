/**
 * **端到端锚点用例**：走真实的 `TranscriptPane` 渲染，而不是像
 * `active-dock-panel.test.tsx` 那样手工往 `document.body` 里塞一个假的
 * `data-dock-target` 节点。那种手工塞法此前让「折叠区卸载锚点」这个缺陷整个漏了网
 * ——假节点从来不会被折叠卸载，缺陷因此无从现形（review finding 1）。
 *
 * 覆盖两条真实存在、design.md D4 此前的免责理由（"目标不在 DOM = 那一行已被转录
 * 移除"）没说全的路：
 * 1. `TaskListCard` 折叠时，内部 `TaskItem` 的 `data-dock-target` 跟着卸载
 *    （`ProcessShell.tsx` 的 `{open ? content : null}`）——但那一行还在活跃，
 *    只是暂时看不见而已，不是"已被移除"。
 * 2. 转录只渲染最后 400 行（`AppTranscript.tsx` 的 `TRANSCRIPT_WINDOW`），面板吃的
 *    是未截窗的全量 `rows`——早期仍未完成的项会被挤出渲染窗口。
 *
 * 两条都要求"看得见的降级"，不许静默失败。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ActiveDock } from '@topos/plugin-work/ui';
import { TranscriptPane } from '@/AppTranscript.js';
import { applyFrame, emptyTranscript, type GuiRow } from '@/transcript-model.js';

afterEach(cleanup);

beforeEach(() => {
  // 折叠场景不折叠断点：面板要以展开面板呈现，不是徽章。
  Object.defineProperty(window, 'innerWidth', {
    writable: true,
    configurable: true,
    value: 1600,
  });
});

function tasks(): readonly GuiRow[] {
  return applyFrame(emptyTranscript(), {
    v: 1,
    runId: 'r',
    seq: 1,
    ts: 1,
    kind: 'event',
    event: {
      type: 'work.delta',
      added: [
        { id: 'a', title: '注册插件', status: 'in_progress', scope: 'session', assignee: 'self' },
        { id: 'b', title: '接入审批', status: 'blocked', scope: 'session', assignee: 'self' },
      ],
    },
  } as never).rows;
}
let activeTasks: readonly GuiRow[] = [];
beforeEach(() => {
  activeTasks = tasks();
});

describe('活跃条目浮坞：锚点降级链（端到端，真实转录 DOM）', () => {
  it('面板列出的每一条，在真实转录里折叠之前都能查到锚点', () => {
    render(
      <TranscriptPane
        transcript={{ rows: activeTasks, lastSeq: 2, seen: new Set() }}
        session={undefined}
      />,
    );
    render(<ActiveDock rows={activeTasks} />);
    for (const row of activeTasks) {
      expect(document.querySelector(`[data-dock-target="${row.id}"]`)).not.toBeNull();
    }
  });

  it('清单卡折叠之后，点面板一行仍然滚得到——降级到卡片锚点并展开它', () => {
    render(
      <TranscriptPane
        transcript={{ rows: activeTasks, lastSeq: 2, seen: new Set() }}
        session={undefined}
      />,
    );
    render(<ActiveDock rows={activeTasks} />);

    // 用户手动收起「任务列表」清单卡。
    const toggle = document.querySelector('[data-task-list] [data-process-toggle]');
    expect(toggle).not.toBeNull();
    fireEvent.click(toggle as HTMLElement);
    expect(document.querySelector('[data-task-list]')?.getAttribute('data-process-open')).toBe(
      'false',
    );
    // 折叠之后，行级锚点确实跟着卸载了——这正是这条用例要复现的缺陷现场。
    expect(document.querySelector('[data-dock-target="@topos/plugin-work:task:a"]')).toBeNull();

    const card = document.querySelector('[data-task-list]') as HTMLElement;
    const scrollIntoView = vi.fn();
    card.scrollIntoView = scrollIntoView;

    fireEvent.click(
      document.querySelector('[data-dock-row="@topos/plugin-work:task:a"]') as HTMLElement,
    );

    // 降级链生效：卡片被滚过去了……
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    // ……而且卡片被展开了，行级锚点重新回到 DOM 里。
    expect(document.querySelector('[data-task-list]')?.getAttribute('data-process-open')).toBe(
      'true',
    );
    expect(document.querySelector('[data-dock-target="@topos/plugin-work:task:a"]')).not.toBeNull();
  });

  it('折叠区里的第二条任务同样能各自查到卡片、各自展开', () => {
    render(
      <TranscriptPane
        transcript={{ rows: activeTasks, lastSeq: 2, seen: new Set() }}
        session={undefined}
      />,
    );
    render(<ActiveDock rows={activeTasks} />);
    fireEvent.click(
      document.querySelector('[data-task-list] [data-process-toggle]') as HTMLElement,
    );

    const card = document.querySelector('[data-task-list]') as HTMLElement;
    card.scrollIntoView = vi.fn();

    fireEvent.click(
      document.querySelector('[data-dock-row="@topos/plugin-work:task:b"]') as HTMLElement,
    );
    expect(document.querySelector('[data-dock-target="@topos/plugin-work:task:b"]')).not.toBeNull();
  });

  it('目标既没有行级锚点、也没有所属卡片时，给出看得见的反馈，不静默失败', () => {
    /*
     * 模拟"完全没进转录 DOM"的场景（窗口截断/尚未渲染都会长这样）：只渲染面板，
     * 不渲染任何转录。断言不是"不抛错"这种弱断言，而是面板上确实出现了一条
     * 用户看得见的反馈标记。
     */
    render(<ActiveDock rows={activeTasks} />);
    fireEvent.click(
      document.querySelector('[data-dock-row="@topos/plugin-work:task:a"]') as HTMLElement,
    );
    expect(
      document.querySelector(
        '[data-dock-row="@topos/plugin-work:task:a"] ~ [data-dock-row-missing]',
      ),
    ).not.toBeNull();
  });
});

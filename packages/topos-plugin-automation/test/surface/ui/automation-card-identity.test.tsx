// @vitest-environment jsdom
/**
 * **定时任务卡片上不摆内部标识。**
 *
 * 用户截图里那张卡片上有两处：任务名下面印着 `task-20260824T00…`，而「工作区」那一格
 * 显示的是 `w`。两处都是**代码里的键**，而 `control/rules/user-facing-copy.md` 明令这类东西
 * 不许当名词抛给用户。任务标识那一串更是自打嘴巴——`automation-commands.ts` 的
 * `newAutomationTaskId` 上逐字写着「它不是给用户读的名字」。
 *
 * ## 两条处置不一样，因为两件事不一样
 *
 * - **任务标识**：屏幕上撤掉，但排障时还得查得到，因此挪进卡片的 `title`。
 * - **工作区**：它有真名字（编辑页那个下拉就是按名字选的），因此**反查**；
 *   查不到才退回标识——那时它至少还是一条线索，而编一个名字出来不是。
 *
 * 判据落在结构与取值上（那一串在不在正文里、那一格显示的是哪个字符串），
 * 不落在措辞上。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { emptyAutomation, type AutomationPort } from '@/surface/model/automation-view.js';
import { AutomationPane, type AutomationEditorContext } from '@/surface/ui/AutomationPane.js';
import { type ListedWorkspace } from '@topos/ui/surface.js';

afterEach(cleanup);

const TASK_ID = 'task-20260824T000419-397d';

const WORKSPACES: readonly ListedWorkspace[] = [
  { id: 'w', name: '产品研发' },
  { id: 'w2', name: '市场运营' },
];

const TASK = {
  taskId: TASK_ID,
  name: '每日晨报',
  enabled: true,
  timeZone: 'Asia/Shanghai',
  approvedMode: 'read-only',
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
  nextRun: { state: 'scheduled', atEpochMs: Date.UTC(2026, 8, 1, 1, 0) },
  workspaceId: 'w',
} as const;

const EDITOR: AutomationEditorContext = {
  workspaces: WORKSPACES,
  models: [],
  skills: [],
  summons: [],
  onConfigureModel: () => undefined,
  onManageSkills: () => undefined,
};

function paint(task: Record<string, unknown> = {}) {
  const port: AutomationPort = {
    ...emptyAutomation(),
    service: { state: 'running', detail: '' },
    tasks: [{ ...TASK, ...task }] as never,
  };
  return render(<AutomationPane automation={port} editor={EDITOR} />);
}

it('页签由统一页面容器呈现', () => {
  const view = paint();
  expect(
    view.container.querySelector('[role="tablist"]')?.closest('[data-pane-tabs]'),
  ).not.toBeNull();
  expect(view.container.querySelector('[role="separator"]')).toBeNull();
});

/** 卡片正文里所有能读到的字。**`title` 属性不算正文**——那一格刻意只在悬停时露面。 */
function cardText(container: HTMLElement): string {
  return container.querySelector(`[data-automation-task="${TASK_ID}"]`)?.textContent ?? '';
}

/** 某一格事实（`<dt>` 标签 → `<dd>` 取值）。 */
function factValue(container: HTMLElement, label: string): string | null {
  const terms = [...container.querySelectorAll('dt')];
  const term = terms.find((one) => one.textContent === label);
  return term?.nextElementSibling?.textContent ?? null;
}

describe('卡片上不摆内部标识', () => {
  it('任务标识不出现在卡片正文里', () => {
    const view = paint();

    expect(cardText(view.container)).not.toContain(TASK_ID);
  });

  /**
   * **撤掉不等于扔掉。** 排障时那一串仍是唯一能对上盘上那份文件的东西，
   * 因此它必须还在这张卡上找得到——只是不占正文。
   */
  it('但它仍留在卡片上，供排障时对得上盘上那份文件', () => {
    const view = paint();

    const titled = [...view.container.querySelectorAll('[title]')].map(
      (one) => one.getAttribute('title') ?? '',
    );
    expect(titled.filter((one) => one.includes(TASK_ID))).not.toEqual([]);
  });

  it('工作区那一格显示的是名字，不是标识', () => {
    const view = paint();

    expect(factValue(view.container, '工作区')).toBe('产品研发');
  });

  /**
   * **查不到就退回标识。** 那条工作区可能已经被删了，或这一屏还没拿到清单；
   * 此时摆出标识至少还是一条线索，而空白或一个编出来的名字不是。
   */
  it('清单里查不到那条工作区时退回标识，不留白', () => {
    const view = paint({ workspaceId: 'w-gone' });

    expect(factValue(view.container, '工作区')).toBe('w-gone');
  });

  /** 没绑工作区不是缺陷，是任务自己的形态：那一行整条不出现。 */
  it('没绑工作区时那一格整条不出现', () => {
    const view = paint({ workspaceId: undefined });

    expect(factValue(view.container, '工作区')).toBeNull();
  });
});

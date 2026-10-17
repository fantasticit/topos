// @vitest-environment jsdom
/**
 * 「允许读取网页」在界面上的行为（`topos-automation-network-read` design §2.3、§6，S-ANR-1～4）。
 *
 * - 编辑页：开关在「执行权限」那一块里，缺省关；拨开再保存，载荷带着它；回执刷新后仍是落盘那一份；
 *   开与关不换说明（状态只由开关表达）。
 * - 卡片与详情：关时与从前逐节点相同；开时只并入「执行权限」那一格的值，不另起一行。
 *
 * 断言落在结构与载荷上，不断言文案与颜色。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  emptyAutomationDraft,
  type AutomationDraft,
  type AutomationTaskFields,
} from '@/surface/model/automation-draft.js';
import { emptyAutomation, type AutomationPort } from '@/surface/model/automation-view.js';
import { AutomationEditor } from '@/surface/ui/AutomationEditor.js';
import { AutomationPane, type AutomationEditorContext } from '@/surface/ui/AutomationPane.js';

afterEach(cleanup);

const SHANGHAI = 'Asia/Shanghai';
const SWITCH = '[data-automation-network-read-switch]';
const FIELD = '[data-automation-field="networkRead"]';

function filledDraft(patch: Partial<AutomationDraft> = {}): AutomationDraft {
  return {
    ...emptyAutomationDraft(SHANGHAI),
    name: '行业动态晨报',
    prompt: '搜索过去 24 小时的公开报道，整理成一份晨报。',
    ...patch,
  };
}

function mount(options: {
  readonly initial?: AutomationDraft;
  readonly onSubmit?: (task: AutomationTaskFields) => void | Promise<AutomationTaskFields | null>;
}) {
  const seen: AutomationDraft[] = [];
  function Harness() {
    const [draft, setDraft] = useState(options.initial ?? filledDraft());
    return (
      <AutomationEditor
        value={draft}
        workspaces={[{ id: 'w1', name: '主工作区' }]}
        models={[]}
        skills={[]}
        summons={[]}
        timeZones={[SHANGHAI]}
        now={() => Date.UTC(2026, 9, 16)}
        onConfigureModel={vi.fn()}
        onManageSkills={vi.fn()}
        onChange={(next) => {
          seen.push(next);
          setDraft(next);
        }}
        onSubmit={options.onSubmit ?? vi.fn()}
      />
    );
  }
  render(<Harness />);
  return { latest: (): AutomationDraft | undefined => seen[seen.length - 1] };
}

const pick = (selector: string): HTMLElement =>
  document.querySelector(selector) as unknown as HTMLElement;

describe('编辑页：「允许读取网页」开关', () => {
  it('新建任务缺省为关', () => {
    mount({ initial: emptyAutomationDraft(SHANGHAI) });

    expect(pick(SWITCH).getAttribute('aria-checked')).toBe('false');
  });

  it('开关住在「执行权限」那一块，与两档单选同处一节', () => {
    mount({});

    const section = pick(FIELD).closest('section');
    expect(section?.querySelectorAll('[data-automation-mode-option]').length).toBe(2);
  });

  it('开关是可被读屏识别的开关，名字取自这一行的标题', () => {
    mount({});

    const control = pick(SWITCH);
    expect([control.getAttribute('role'), control.getAttribute('aria-label') !== null]).toEqual([
      'switch',
      true,
    ]);
  });

  it('拨开之后保存，交出去的载荷带着 networkRead: true', () => {
    const submit = vi.fn();
    mount({ onSubmit: submit });

    fireEvent.click(pick(SWITCH));
    fireEvent.click(pick('[data-automation-save]'));

    expect(submit.mock.calls[0]?.[0]).toMatchObject({ networkRead: true });
  });

  it('不碰它直接保存，交出去的是关', () => {
    const submit = vi.fn();
    mount({ onSubmit: submit });

    fireEvent.click(pick('[data-automation-save]'));

    expect(submit.mock.calls[0]?.[0]).toMatchObject({ networkRead: false });
  });

  it('保存回执刷新表单之后，开关以落盘那一份为准', async () => {
    const persisted: AutomationTaskFields = {
      name: '行业动态晨报',
      enabled: true,
      prompt: '搜索过去 24 小时的公开报道，整理成一份晨报。',
      approvedMode: 'read-only',
      networkRead: true,
      timeZone: SHANGHAI,
      graceSeconds: 300,
      effectiveRange: { fromDate: null, untilDate: null },
      trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
    };
    const view = mount({ onSubmit: () => Promise.resolve(persisted) });

    fireEvent.click(pick(SWITCH));
    fireEvent.click(pick('[data-automation-save]'));

    await waitFor(() => {
      expect(view.latest()?.networkRead).toBe(true);
    });
    expect(pick(SWITCH).getAttribute('aria-checked')).toBe('true');
  });

  it('开与关不换说明：状态只由开关表达', () => {
    mount({ initial: filledDraft({ networkRead: false }) });
    const off = pick(FIELD).textContent;
    cleanup();
    mount({ initial: filledDraft({ networkRead: true }) });

    expect(pick(FIELD).textContent).toBe(off);
  });
});

const TASK_ID = 'morning-news';

const TASK = {
  taskId: TASK_ID,
  name: '行业动态晨报',
  enabled: true,
  timeZone: SHANGHAI,
  approvedMode: 'read-only',
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
  nextRun: { state: 'scheduled', atEpochMs: Date.UTC(2026, 9, 17, 1, 0) },
  workspaceId: 'w',
} as const;

const EDITOR: AutomationEditorContext = {
  workspaces: [{ id: 'w', name: '产品研发' }],
  models: [],
  skills: [],
  summons: [],
  onConfigureModel: () => undefined,
  onManageSkills: () => undefined,
};

function paint(task: Record<string, unknown>) {
  const port: AutomationPort = {
    ...emptyAutomation(),
    service: { state: 'running', detail: '' },
    tasks: [{ ...TASK, ...task }] as never,
  };
  return render(<AutomationPane automation={port} editor={EDITOR} />);
}

function card(container: HTMLElement): Element {
  return container.querySelector(`[data-automation-task="${TASK_ID}"]`) as Element;
}

/** 「执行权限」那一格的值：卡片上与模式选项同名的 `<dt>` 之后那一格。 */
function scopeValue(root: ParentNode): string | null {
  const terms = [...root.querySelectorAll('dt')];
  const term = terms.find((one) => one.textContent === '执行权限');
  return term?.nextElementSibling?.textContent ?? null;
}

describe('卡片与详情：开启时只并入「执行权限」那一格', () => {
  it('关闭时卡片与老宿主（不回这一格）逐节点相同', () => {
    const legacy = card(paint({}).container).innerHTML;
    cleanup();
    const off = card(paint({ networkRead: false }).container).innerHTML;

    expect(off).toBe(legacy);
  });

  it('开启时不另起一行，只是「执行权限」那一格的值在档位名之后多了注明', () => {
    const offView = paint({ networkRead: false });
    const offRows = card(offView.container).querySelectorAll('dt').length;
    const offValue = scopeValue(card(offView.container));
    cleanup();
    const onView = paint({ networkRead: true });
    const onValue = scopeValue(card(onView.container));

    expect(card(onView.container).querySelectorAll('dt').length).toBe(offRows);
    expect([onValue !== offValue, onValue?.startsWith(offValue ?? '\u0000')]).toEqual([true, true]);
  });

  it('详情与卡片读同一个判据', async () => {
    const view = paint({ networkRead: true });
    const onCard = scopeValue(card(view.container));

    fireEvent.click(pick(`[data-automation-details="${TASK_ID}"]`));

    await waitFor(() => {
      expect(document.querySelector('.ant-drawer')).not.toBeNull();
    });
    expect(scopeValue(document.querySelector('.ant-drawer') as ParentNode)).toBe(onCard);
  });
});

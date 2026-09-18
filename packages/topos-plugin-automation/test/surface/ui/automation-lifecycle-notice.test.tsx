// @vitest-environment jsdom
/**
 * **「执行时机」那一段收得起来，而且收起之后记得住。**
 *
 * 用户报的症状：编辑页顶上那条琥珀色的长提示每次打开都在，读过一次之后只是噪音。
 *
 * 这一份守三件事，一件都不能少：
 *
 *  1. **收起之后那一段真的不在了**（不是被压扁、不是被挪到别处）。
 *  2. **再打开仍然不在**——判据是"卸载重挂之后"，那是用户关掉编辑页再进来时真正发生
 *     的事；只在同一次挂载里点两下的用例，对 `useState` 那一半是恒真的。
 *  3. **收起不是消失**：原地留下一个展开得回来的入口。这段话说的是"退出应用就不执行、
 *     错过不补跑"这条硬边界，一个用户读不到的边界等于一个他不知道自己接受了的边界。
 *
 * 判据一律落在 `data-*` 钩子与存储里的值上，**不断言文案、不断言颜色**
 * （`topos/no-presentation-assertion`）。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { emptyAutomationDraft } from '@/surface/model/automation-draft.js';
import { AutomationEditor } from '@/surface/ui/AutomationEditor.js';
import { AutomationLifecycleNotice } from '@/surface/ui/AutomationLifecycleNotice.js';

const KEY = 'topos.automation.lifecycle-notice.v1';

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

/** 屏幕上现在有几段展开着的执行时机说明、几个收起之后的入口。 */
function shape(): { readonly full: number; readonly summary: number } {
  return {
    full: document.querySelectorAll('[data-automation-lifecycle]').length,
    summary: document.querySelectorAll('[data-automation-lifecycle-summary]').length,
  };
}

function click(hook: string): void {
  const button = document.querySelector(hook);
  if (button === null) {
    throw new Error(`屏幕上没有 ${hook} 这个入口`);
  }
  fireEvent.click(button);
}

describe('执行时机说明的收起与展开', () => {
  it('没表过态时展开，且不摆收起之后的那个入口', () => {
    render(<AutomationLifecycleNotice />);
    expect(shape()).toEqual({ full: 1, summary: 0 });
  });

  it('收起之后那一段不在了，原地换成一个展开得回来的入口', () => {
    render(<AutomationLifecycleNotice />);
    click('[data-automation-lifecycle-collapse]');
    expect(shape()).toEqual({ full: 0, summary: 1 });
    expect(localStorage.getItem(KEY)).toBe('collapsed');
  });

  it('收起之后重新打开编辑页，它仍然不在', () => {
    render(<AutomationLifecycleNotice />);
    click('[data-automation-lifecycle-collapse]');
    cleanup();
    render(<AutomationLifecycleNotice />);
    expect(shape()).toEqual({ full: 0, summary: 1 });
  });

  it('展开这一下同样记得住', () => {
    localStorage.setItem(KEY, 'collapsed');
    render(<AutomationLifecycleNotice />);
    click('[data-automation-lifecycle-summary]');
    expect(shape()).toEqual({ full: 1, summary: 0 });
    expect(localStorage.getItem(KEY)).toBe('expanded');
    cleanup();
    render(<AutomationLifecycleNotice />);
    expect(shape()).toEqual({ full: 1, summary: 0 });
  });

  it('存储写不进去时，这一次会话里照旧收得起来', () => {
    const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: () => null,
        setItem: () => {
          throw new Error('拒绝访问站点数据');
        },
      },
    });
    try {
      render(<AutomationLifecycleNotice />);
      click('[data-automation-lifecycle-collapse]');
      expect(shape()).toEqual({ full: 0, summary: 1 });
    } finally {
      if (real !== undefined) {
        Object.defineProperty(globalThis, 'localStorage', real);
      }
    }
  });

  /**
   * **Wire**：上面几条测的是这个组件自己，这一条测它在编辑页里真的接着。
   * 组件孤立态全绿而整屏上那个入口根本不在，是本仓栽过的那一类。
   */
  it('编辑页里的那一段收得起来', () => {
    render(
      <AutomationEditor
        value={emptyAutomationDraft('Asia/Shanghai')}
        workspaces={[]}
        models={[]}
        skills={[]}
        summons={[]}
        onChange={() => undefined}
        onSubmit={() => undefined}
        onConfigureModel={() => undefined}
        onManageSkills={() => undefined}
      />,
    );
    const editor = document.querySelector('[data-automation-editor]');
    expect(editor?.querySelectorAll('[data-automation-lifecycle]').length).toBe(1);
    click('[data-automation-lifecycle-collapse]');
    expect(editor?.querySelectorAll('[data-automation-lifecycle]').length).toBe(0);
    expect(editor?.querySelectorAll('[data-automation-lifecycle-summary]').length).toBe(1);
  });
});

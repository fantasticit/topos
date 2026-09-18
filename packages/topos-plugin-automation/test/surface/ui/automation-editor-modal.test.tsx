// @vitest-environment jsdom
/**
 * **编辑那张表是一层浮窗，不是另一屏。**
 *
 * 它此前把整个「定时任务」屏换掉：按下「新建」，列表消失。两处代价都不是审美问题——
 * 用户多半在照着列表里已有的那几条改（这个时段是不是已经有任务了、上一条的提示词是
 * 怎么写的），那份参照在换屏的一瞬间没了；而退出这件事同时变得含糊，页脚那颗「取消」
 * 要一并承担"放弃这次编辑"与"回到列表"。
 *
 * 这一份钉三条**结构性事实**，都不靠像素也不靠措辞：
 *
 *  1. 编辑期间列表**还在**（那正是"浮窗"与"换屏"唯一说得清的差别）；
 *  2. 编辑页落在一个 `role="dialog"` 里（读屏因此说得出"这是一层浮窗"，而不是把它
 *     读成页面的下一段）；
 *  3. 遮罩与 Esc 都不关它——表里有用户已经打进去的字，一次误触不该让它消失。
 *
 * 第三条走的是"按了之后 `onClose` 没被调用"，不是去读 antd 的 props：那种断言只证明
 * 我们传了什么，不证明按下去会发生什么。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { emptyAutomationDraft } from '@/surface/model/automation-draft.js';
import { emptyAutomation, type AutomationEditing } from '@/surface/model/automation-view.js';
import { AutomationPane, type AutomationEditorContext } from '@/surface/ui/AutomationPane.js';

afterEach(cleanup);

const CONTEXT: AutomationEditorContext = {
  workspaces: [],
  models: [],
  skills: [],
  summons: [],
  onConfigureModel: () => undefined,
  onManageSkills: () => undefined,
};

function editing(patch: Partial<AutomationEditing> = {}): AutomationEditing {
  return {
    draft: emptyAutomationDraft('Asia/Shanghai'),
    existing: false,
    saved: false,
    onChange: () => undefined,
    onSubmit: async () => null,
    onClose: () => undefined,
    ...patch,
  };
}

function open(patch: Partial<AutomationEditing> = {}) {
  return render(
    <AutomationPane
      automation={{
        ...emptyAutomation(),
        service: { state: 'running', detail: '后台服务运行正常。' },
        editing: editing(patch),
      }}
      editor={CONTEXT}
    />,
  );
}

describe('新建 / 编辑走浮窗', () => {
  it('编辑期间列表还在', async () => {
    const view = open();
    /* 浮窗走 portal，落在 `document.body` 上而不是渲染容器里。 */
    await waitFor(() => {
      expect(document.querySelector('[data-automation-editor="true"]')).not.toBeNull();
    });
    /* 页签是列表那一屏的骨架；它在，说明底下那一屏没被换掉。 */
    expect(view.container.querySelectorAll('[data-tab]').length).toBeGreaterThan(0);
  });

  it('编辑页落在一层浮窗里', async () => {
    open();
    await waitFor(() => {
      expect(
        document.querySelector('[role="dialog"] [data-automation-editor="true"]'),
      ).not.toBeNull();
    });
  });

  it('点遮罩不关它', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    open({ onClose });
    await waitFor(() => {
      expect(document.querySelector('.ant-modal-mask')).not.toBeNull();
    });
    const wrap = document.querySelector('.ant-modal-wrap');
    if (wrap !== null) {
      await user.click(wrap);
    }
    expect(onClose).not.toHaveBeenCalled();
  });

  it('按 Esc 不关它', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    open({ onClose });
    await waitFor(() => {
      expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    });
    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
  });
});

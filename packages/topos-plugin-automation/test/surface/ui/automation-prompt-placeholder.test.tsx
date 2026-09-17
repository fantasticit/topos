// @vitest-environment jsdom
/**
 * **占位语是编辑器自己的装饰，不是摞在它上面的一层。**
 *
 * 这一份是「光标看不见」那条缺陷的行为面判据。缺陷本身长这样：空着的提示词格点进去，
 * 光标不出现；打得进字（字一进去占位语就不渲染了，光标随即出现）。根因不是颜色也不是
 * 尺寸——是 `MentionTextArea` 当时把占位语渲染成一个 `position: absolute; z-index: 1`
 * 的 `<span>`，摞在可编辑层上面，而光标由浏览器画在可编辑层自己那一层。
 *
 * **为什么钉在结构上而不是钉在像素上**：jsdom 里没有布局引擎也不跑 CSS Module，
 * 遮挡量不出来；而真浏览器里**光标根本截不到**（Playwright 无头与有头都验过，拿旁边
 * 一个普通输入框做过对照，八帧连拍全同）。能被机器守住的那条事实只有一条，但它恰好是
 * 根因本身：**占位语必须落在可编辑元素内部**。落在里面，它就是排版的一部分，光标画在
 * 它前面是自然结果；落在外面，就要靠 `z-index` 去赢，而那场比赛每换一个容器都要
 * 重打一次。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { MentionTextArea } from '@topos/ui/shared/ui/MentionTextArea.js';

afterEach(() => {
  cleanup();
});

/** 渲染一格空的、带占位语的输入，交出那个可编辑元素。 */
async function editable(): Promise<HTMLElement> {
  const view = render(
    <MentionTextArea
      text=""
      onChange={() => undefined}
      label="提示词"
      hook="data-automation-prompt"
      placeholder={'# 目标\n这条任务每次运行要完成什么？'}
    />,
  );
  return view.findByRole('textbox');
}

describe('提示词那一格的占位语', () => {
  it('落在可编辑元素内部，而不是它外面的一层', async () => {
    const box = await editable();
    const carrier = box.querySelector('[data-placeholder]');
    expect(carrier !== null && box.contains(carrier)).toBe(true);
  });

  it('文案由编辑器的装饰带着，不由另一个节点带着', async () => {
    const box = await editable();
    const carrier = box.querySelector('[data-placeholder]');
    expect((carrier?.getAttribute('data-placeholder') ?? '').length > 0).toBe(true);
  });

  it('这一格里没有第二个渲染占位语的节点', async () => {
    const box = await editable();
    /*
     * 浮层那一版是 `<span aria-hidden="true">` 与编辑器**并排**（同一个 `.host` 下），
     * 所以要从组件根往下找，不是从可编辑元素往下找。**它回来时这一条会红**，而只看
     * 「占位语在不在里面」是拦不住的——两份可以同时存在，屏幕上是两行重影。
     */
    const host = box.closest('[data-mention-host]') ?? document.body;
    expect(host.querySelectorAll('span[aria-hidden="true"]').length).toBe(0);
  });
});

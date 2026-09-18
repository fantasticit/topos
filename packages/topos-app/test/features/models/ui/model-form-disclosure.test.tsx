/**
 * 模型配置表单里那两处折叠：**高级设置**与**参数映射**。
 *
 * 两处从前都是原生 `<details>` / `<summary>`——原生 details 的高度没法只靠 CSS 过渡
 * （`::details-content` 太新，本仓要跑的 WKWebView 上不能依赖），于是箭头在转、正文在跳。
 * 换成受控结构之后，**原生 details 白送的那几样必须逐条还在**，少一样都是退化：
 *
 *  - 触发器是真按钮：**回车与空格都能开合**（`<div onClick>` 那种做法在这里当场红）；
 *  - `aria-expanded` 如实翻转，`aria-controls` 指向一个**真实存在**的容器；
 *  - 收起时正文对读屏与 Tab 都不可达（挂 `inert`，而不是靠视觉上看不见糊弄过去）。
 *
 * 这份用例断的是结构与可达性，**一个字的文案、一个色值都不断**。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ProfileFields, emptyProfileDraft } from '@/features/models/ui/model-profile-form.js';

afterEach(cleanup);

function renderForm(): void {
  render(
    <ProfileFields
      value={{
        ...emptyProfileDraft('channel-1', 'chat-model'),
        thinking: {
          kind: 'levels',
          mapping: 'reasoning_effort',
          defaultValue: 'high',
          options: [{ value: 'high', enabled: true }],
        },
      }}
      onChange={vi.fn()}
    />,
  );
}

function toggleOf(hook: string): HTMLElement {
  return document.querySelector(`[${hook}]`) as HTMLElement;
}

/** 触发器声称自己控着哪一块，那一块就得真的在文档里——悬空引用读屏软件读不出来。 */
function controlledBy(toggle: HTMLElement): HTMLElement {
  const id = toggle.getAttribute('aria-controls') ?? '';
  const found = document.getElementById(id);
  if (found === null) {
    throw new Error(`aria-controls 指向的容器不存在：${id}`);
  }
  return found;
}

describe('高级设置这一段', () => {
  it('进场就是摊开的，且触发器如实报出这件事', () => {
    renderForm();

    expect(toggleOf('data-model-advanced-toggle').getAttribute('aria-expanded')).toBe('true');
    expect(controlledBy(toggleOf('data-model-advanced-toggle')).hasAttribute('inert')).toBe(false);
  });

  it('空格键收得起来，回车键再开回去', async () => {
    renderForm();
    const toggle = toggleOf('data-model-advanced-toggle');
    toggle.focus();

    await userEvent.keyboard('[Space]');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    await userEvent.keyboard('[Enter]');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });

  /**
   * 收起时正文仍在 DOM 里（高度过渡要它在场），但**不许还能 Tab 进去**——
   * 一个看不见却收得到焦点的输入框，是键盘用户按下 Tab 之后消失的那一次。
   */
  it('收起之后正文对读屏与 Tab 都不可达', async () => {
    renderForm();
    const toggle = toggleOf('data-model-advanced-toggle');

    await userEvent.click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(controlledBy(toggle).hasAttribute('inert')).toBe(true);
  });
});

describe('参数映射这一段', () => {
  it('进场收起，正文不可达', () => {
    renderForm();
    const toggle = toggleOf('data-thinking-mapping-toggle');

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(controlledBy(toggle).hasAttribute('inert')).toBe(true);
  });

  it('回车键展开，空格键收回', async () => {
    renderForm();
    const toggle = toggleOf('data-thinking-mapping-toggle');
    toggle.focus();

    await userEvent.keyboard('[Enter]');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(controlledBy(toggle).hasAttribute('inert')).toBe(false);

    await userEvent.keyboard('[Space]');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(controlledBy(toggle).hasAttribute('inert')).toBe(true);
  });

  /** 两处折叠各管各的：开一处不许把另一处也带开或带合。 */
  it('展开映射不动高级设置那一段', async () => {
    renderForm();

    await userEvent.click(toggleOf('data-thinking-mapping-toggle'));

    expect(toggleOf('data-model-advanced-toggle').getAttribute('aria-expanded')).toBe('true');
  });
});

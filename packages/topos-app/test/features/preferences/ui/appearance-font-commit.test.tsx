import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ThemeCenter } from '@/features/preferences/ui/ThemeCenter.js';
import { NATIVE_SKIN } from '@/shared/theme/skin.js';

afterEach(cleanup);

/**
 * **字体那两个框不许边敲边生效。**
 *
 * 它们此前是 `onChange` 直接 `dispatch`，于是每一次按键都触发两件重活：整页
 * 重写 `:root` 的字体变量并重绘，以及 `useAppearanceSync` 往盘上推一次。敲一个
 * 中文词（每个字先出拼音再出汉字）等于十几轮，用户报的卡就是它。
 *
 * **中间状态本来也没有意义**：`font` 是一串 CSS font-family，敲到一半那一串
 * （`Pweiwei'r微软ya雅黑`）不是任何一个能用的值，把它写进 `:root` 只会让整页
 * 先塌到后备字体再弹回来。所以判据是「敲字期间一次都不推」，不是「少推几次」——
 * 防抖也能让它不卡，但防抖仍然会把半截值写上屏。
 */
function renderThemeCenter(overrides?: { font?: string; monoFont?: string }) {
  const dispatch = vi.fn();
  const view = render(
    <ThemeCenter
      scheme="light"
      font={overrides?.font ?? ''}
      typeSize={14}
      monoFont={overrides?.monoFont ?? ''}
      codeSize={13}
      motion="system"
      fontSmoothing
      skin={NATIVE_SKIN}
      skins={[]}
      dispatch={dispatch}
    />,
  );
  const fontOf = (marker: string) =>
    view.container.querySelector(`[${marker}]`) as HTMLInputElement;
  return { dispatch, view, fontOf };
}

/** 只看字体那一格的推送——同一个 `dispatch` 还收着配色、字号等别的动作。 */
function fontPushes(dispatch: ReturnType<typeof vi.fn>, key: 'font' | 'monoFont') {
  return dispatch.mock.calls.filter(
    (call) =>
      (call[0] as { type?: string; appearance?: Record<string, unknown> }).type === 'appearance' &&
      key in ((call[0] as { appearance?: Record<string, unknown> }).appearance ?? {}),
  );
}

describe('外观里的字体输入', () => {
  it('敲字期间一次都不推送', async () => {
    const { dispatch, fontOf } = renderThemeCenter();

    await userEvent.type(fontOf('data-appearance-font'), 'Songti SC');

    expect(fontPushes(dispatch, 'font')).toHaveLength(0);
  });

  it('敲到一半的那串仍留在框里——不推送不等于不让人看见自己在敲什么', async () => {
    const { fontOf } = renderThemeCenter();
    const input = fontOf('data-appearance-font');

    await userEvent.type(input, 'Songti');

    expect(input.value).toBe('Songti');
  });

  it('回车提交一次，提交的是整串', async () => {
    const { dispatch, fontOf } = renderThemeCenter();

    await userEvent.type(fontOf('data-appearance-font'), 'Songti SC{Enter}');

    const pushes = fontPushes(dispatch, 'font');
    expect(pushes).toHaveLength(1);
    expect(pushes[0]?.[0]).toEqual({ type: 'appearance', appearance: { font: 'Songti SC' } });
  });

  it('失焦提交一次', async () => {
    const { dispatch, fontOf } = renderThemeCenter();

    await userEvent.type(fontOf('data-appearance-font'), 'Songti SC');
    await userEvent.tab();

    const pushes = fontPushes(dispatch, 'font');
    expect(pushes).toHaveLength(1);
    expect(pushes[0]?.[0]).toEqual({ type: 'appearance', appearance: { font: 'Songti SC' } });
  });

  it('没改动就失焦，不推送', async () => {
    const { dispatch, fontOf } = renderThemeCenter({ font: 'Songti SC' });

    await userEvent.click(fontOf('data-appearance-font'));
    await userEvent.tab();

    expect(fontPushes(dispatch, 'font')).toHaveLength(0);
  });

  it('Esc 撤回到原值且不推送——敲错了要有一条退路', async () => {
    const { dispatch, fontOf } = renderThemeCenter({ font: 'Songti SC' });
    const input = fontOf('data-appearance-font');

    await userEvent.clear(input);
    await userEvent.type(input, 'Heiti{Escape}');

    expect(input.value).toBe('Songti SC');
    expect(fontPushes(dispatch, 'font')).toHaveLength(0);
  });

  it('Esc 撤回之后再失焦也不推送', async () => {
    const { dispatch, fontOf } = renderThemeCenter({ font: 'Songti SC' });
    const input = fontOf('data-appearance-font');

    await userEvent.type(input, 'Heiti{Escape}');
    await userEvent.tab();

    expect(fontPushes(dispatch, 'font')).toHaveLength(0);
  });

  /*
   * 换主题、灌回设置都会从外面改这一格。**没在敲的时候必须跟上**，否则用户换了个
   * 主题、这一格还停在旧字体上，而屏幕上已经是新的——框里的字与眼前的界面不是一回事。
   */
  it('没在敲的时候，外面改了值框里要跟上', () => {
    const { view } = renderThemeCenter({ font: 'Songti SC' });

    view.rerender(
      <ThemeCenter
        scheme="light"
        font="Heiti SC"
        typeSize={14}
        monoFont=""
        codeSize={13}
        motion="system"
        fontSmoothing
        skin={NATIVE_SKIN}
        skins={[]}
        dispatch={vi.fn()}
      />,
    );

    expect((view.container.querySelector('[data-appearance-font]') as HTMLInputElement).value).toBe(
      'Heiti SC',
    );
  });

  it('代码字体那一格是同一套规矩', async () => {
    const { dispatch, fontOf } = renderThemeCenter();

    await userEvent.type(fontOf('data-appearance-mono'), 'Menlo');
    expect(fontPushes(dispatch, 'monoFont')).toHaveLength(0);

    await userEvent.tab();
    const pushes = fontPushes(dispatch, 'monoFont');
    expect(pushes).toHaveLength(1);
    expect(pushes[0]?.[0]).toEqual({ type: 'appearance', appearance: { monoFont: 'Menlo' } });
  });
});

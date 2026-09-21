import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ThemeCenter } from '@/features/preferences/ui/ThemeCenter.js';
import { NATIVE_SKIN, hexToChannel, userSkinOf } from '@/shared/theme/skin.js';
import { DEFAULT_OVERLAY } from '@/shared/theme/wallpaper-overlay.js';

afterEach(() => {
  cleanup();
  document.documentElement.style.removeProperty('--bg-mask');
  document.documentElement.style.removeProperty('--surface-veil-opacity');
});

/**
 * **壁纸叠加那一节：拖着看得见，松手才落盘。**
 *
 * 用户原话：「你在外观里加个设置 mask 和不透明度的控件，我来实时调整。」
 *
 * ## 判据为什么是「拖动期间一次都不推」而不是「少推几次」
 *
 * 本仓刚栽过一次同形的：外观里那两个字体框是 `onChange` 直接 `dispatch`，每一次按键
 * 都整页重绘并往盘上推一次（提交 `39656914`）。滑块比那个更密——一次拖动是几十到
 * 上百个 `change`，每一个都要走 `desktop.skin.save`，而用户皮肤带着整张图的 data URL。
 *
 * 防抖治不了它：防抖压的是轮数，压不住「这一路上每一帧都可能被存下来」。所以分成
 * 两件事——**拖动期间只写根节点上那两格 CSS 变量**（屏幕当场变），**松手才提交**。
 *
 * ## 键盘就是这条路
 *
 * rc-slider 的手柄上 `keydown` 走 `onChange`、`keyup` 走 `onChangeComplete`，
 * 与按下拖动再松手逐字是同两个回调。jsdom 里量不出鼠标位置，而这条路量得出。
 */
const WALLPAPER = userSkinOf('data:image/png;base64,aa', {
  appearance: 'dark',
  colors: { accent: '#E0B458', secondary: '#7A86D8', surface: '#171A2E', text: '#F0E6C8' },
});

const ARROW_RIGHT = 39;

function mount(skin = WALLPAPER, scheme: 'light' | 'dark' = 'dark') {
  const dispatch = vi.fn();
  const view = render(
    <ThemeCenter
      scheme={scheme}
      font=""
      typeSize={14}
      monoFont=""
      codeSize={13}
      motion="system"
      fontSmoothing
      skin={skin}
      skins={[skin]}
      dispatch={dispatch}
    />,
  );
  const handleOf = (marker: string): HTMLElement =>
    view.container.querySelector(`[${marker}] [role='slider']`) as HTMLElement;
  return { dispatch, view, handleOf };
}

/** 只看落到这套皮肤上的那些动作——同一个 `dispatch` 还收着配色、字号等别的。 */
function skinPushes(dispatch: ReturnType<typeof vi.fn>) {
  return dispatch.mock.calls
    .map((call) => call[0] as { type?: string; skin?: { heroComposition?: unknown } })
    .filter((action) => action.type === 'skin');
}

function rootMask(): string {
  return document.documentElement.style.getPropertyValue('--bg-mask');
}

/**
 * 滑块按**百分点**走：实现拿到的是整数百分比，除以 100 才成为存下去的那个数。
 * 期望值也照这条路算——写成 `0.4 + 0.01` 的话，JS 给的是 0.41000000000000003，
 * 而屏幕上和盘上都是 0.41，用例会红在一个不存在的差上。
 */
function stepped(base: number, steps: number): number {
  return (base * 100 + steps) / 100;
}

describe('壁纸叠加那一节', () => {
  /**
   * **没有设置图片主题时整节不出现。** 摆一个点了没反应的控件是本仓明令的坏法：
   * 遮罩与薄纱只在 `data-bg-image='on'` 那一档下才画得出来，没壁纸时拖到哪儿都一样。
   */
  it('没有壁纸时整节不出现', () => {
    const { view } = mount(NATIVE_SKIN, 'light');

    expect(view.container.querySelector('[data-theme-section="overlay"]')).toBeNull();
  });

  it('有壁纸时三行都在', () => {
    const { view } = mount();

    expect(view.container.querySelector('[data-theme-section="overlay"]')).not.toBeNull();
    for (const marker of [
      'data-overlay-mask-color',
      'data-overlay-mask-opacity',
      'data-overlay-panel-opacity',
    ]) {
      expect(view.container.querySelector(`[${marker}]`)).not.toBeNull();
    }
  });

  it('滑块的初值就是这一档缺省', () => {
    const { handleOf } = mount();

    expect(handleOf('data-overlay-mask-opacity').getAttribute('aria-valuenow')).toBe(
      String(DEFAULT_OVERLAY.dark.maskOpacity * 100),
    );
    expect(handleOf('data-overlay-panel-opacity').getAttribute('aria-valuenow')).toBe(
      String(DEFAULT_OVERLAY.dark.panelOpacity * 100),
    );
  });

  /**
   * **这一条是这一轮的全部主张。** 拖动期间一次都不推——不是少推几次。
   */
  it('拖动期间一次都不推', () => {
    const { dispatch, handleOf } = mount();
    const handle = handleOf('data-overlay-mask-opacity');

    for (let step = 0; step < 6; step += 1) {
      fireEvent.keyDown(handle, { keyCode: ARROW_RIGHT });
    }

    expect(skinPushes(dispatch)).toHaveLength(0);
  });

  /**
   * **不推不等于看不见。** 拖动期间屏幕上必须当场跟着变，否则这个控件就成了
   * 「拖完松手再看」——用户要的恰恰是实时。
   */
  it('拖动期间根节点上那一格当场跟着变', () => {
    const { handleOf } = mount();

    fireEvent.keyDown(handleOf('data-overlay-mask-opacity'), { keyCode: ARROW_RIGHT });

    expect(rootMask()).toBe(
      `${hexToChannel(DEFAULT_OVERLAY.dark.maskColor)} / ${String(
        DEFAULT_OVERLAY.dark.maskOpacity + 0.01,
      )}`,
    );
  });

  it('松手提交一次，提交的是松手那一刻的值', () => {
    const { dispatch, handleOf } = mount();
    const handle = handleOf('data-overlay-mask-opacity');

    for (let step = 0; step < 3; step += 1) {
      fireEvent.keyDown(handle, { keyCode: ARROW_RIGHT });
    }
    fireEvent.keyUp(handle, { keyCode: ARROW_RIGHT });

    const pushed = skinPushes(dispatch);
    expect(pushed).toHaveLength(1);
    expect(pushed[0]?.skin?.heroComposition).toEqual({
      maskOpacity: stepped(DEFAULT_OVERLAY.dark.maskOpacity, 3),
    });
  });

  /**
   * **只交用户真动过的那几格。** 拖了面板那一格就把遮罩也一起钉成缺省的话，
   * 用户切一次明暗会发现遮罩颜色不跟着换了——他明明没碰过它。
   */
  it('只动了一格时，另外两格不被一起钉死', () => {
    const { dispatch, handleOf } = mount();
    const handle = handleOf('data-overlay-panel-opacity');

    fireEvent.keyDown(handle, { keyCode: ARROW_RIGHT });
    fireEvent.keyUp(handle, { keyCode: ARROW_RIGHT });

    expect(skinPushes(dispatch)[0]?.skin?.heroComposition).toEqual({
      panelOpacity: stepped(DEFAULT_OVERLAY.dark.panelOpacity, 1),
    });
  });

  /**
   * **焦点那几格不许被这一节顺手抹掉。** 主题作者给的构图与用户调的叠加住在同一张表上，
   * 提交时整表覆盖的话，模型刚配好的焦点会在用户拖一下滑块时消失。
   */
  it('提交时把主题给的焦点原样带上', () => {
    const composed = { ...WALLPAPER, heroComposition: { focusX: 0.14, safeArea: 'left' as const } };
    const { dispatch, handleOf } = mount(composed);
    const handle = handleOf('data-overlay-mask-opacity');

    fireEvent.keyDown(handle, { keyCode: ARROW_RIGHT });
    fireEvent.keyUp(handle, { keyCode: ARROW_RIGHT });

    expect(skinPushes(dispatch)[0]?.skin?.heroComposition).toEqual({
      focusX: 0.14,
      safeArea: 'left',
      maskOpacity: DEFAULT_OVERLAY.dark.maskOpacity + 0.01,
    });
  });

  /**
   * **「恢复默认」撤的是这三格，不是整张表。** 撤成 `undefined` 的话，主题作者给的
   * 焦点会跟着一起没。
   */
  it('恢复默认撤掉这三格，焦点留着', () => {
    const composed = {
      ...WALLPAPER,
      heroComposition: { focusX: 0.14, maskColor: '#112233', panelOpacity: 0.8 },
    };
    const { dispatch, view } = mount(composed);

    fireEvent.click(view.container.querySelector('[data-overlay-reset]') as HTMLElement);

    expect(skinPushes(dispatch)[0]?.skin?.heroComposition).toEqual({ focusX: 0.14 });
  });

  it('一格都没设过时，恢复默认那枚按钮不出现——它撤不掉任何东西', () => {
    const { view } = mount();

    expect(view.container.querySelector('[data-overlay-reset]')).toBeNull();
  });

  /**
   * **外面换了皮肤，控件要跟上。** 否则用户换了一张壁纸、屏幕已经是那一张的设置，
   * 而滑块还停在上一张那一档——框里的数与眼前的界面不是一回事。
   */
  it('外面换了皮肤时滑块跟上', () => {
    const { view, handleOf } = mount();

    view.rerender(
      <ThemeCenter
        scheme="dark"
        font=""
        typeSize={14}
        monoFont=""
        codeSize={13}
        motion="system"
        fontSmoothing
        skin={{ ...WALLPAPER, id: 'other', heroComposition: { panelOpacity: 0.2 } }}
        skins={[WALLPAPER]}
        dispatch={vi.fn()}
      />,
    );

    expect(handleOf('data-overlay-panel-opacity').getAttribute('aria-valuenow')).toBe('20');
  });
});

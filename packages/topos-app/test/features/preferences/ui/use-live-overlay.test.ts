import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useLiveOverlay } from '@/features/preferences/ui/use-live-overlay.js';
import { hexToChannel } from '@/shared/theme/skin.js';
import { DEFAULT_OVERLAY } from '@/shared/theme/wallpaper-overlay.js';

afterEach(() => {
  cleanup();
  document.documentElement.style.removeProperty('--bg-mask');
  document.documentElement.style.removeProperty('--surface-veil-opacity');
  delete document.documentElement.dataset.overlayTuning;
});

/**
 * **「拖着看得见、松手才落盘」这条分工住在这一层。**
 *
 * 界面那一侧的用例（`wallpaper-overlay-controls.test.tsx`）把两条滑块从手柄一路走到
 * `dispatch`，走的是 rc-slider 的 `keydown` / `keyup`——与按下拖动再松手逐字是同两个
 * 回调。**取色器那条走不到**：antd 的取色面板是个浮层，jsdom 里点开之后面板不进
 * DOM（实测点了 trigger 之后一个 `input` 都找不到），而面板里的拖动还要靠
 * `getBoundingClientRect`，那在 jsdom 里恒为零。
 *
 * 所以取色那条路钉在这一层：**判定本身只有这一份**，两种控件接的是同两个函数
 * （`preview` / `settle`），界面那一侧再由上面那份用例证明它接的确实是这两个。
 * 这一条如实记着：取色器从面板一路到 `dispatch` 没有自动化用例，由实机截图兜底。
 */
function hook(composition?: Parameters<typeof useLiveOverlay>[0]) {
  const commit = vi.fn();
  const view = renderHook(() => useLiveOverlay(composition, 'dark', commit));
  return { commit, view };
}

function rootMask(): string {
  return document.documentElement.style.getPropertyValue('--bg-mask');
}

describe('壁纸叠加的实时预览', () => {
  it('预览期间一次都不提交', () => {
    const { commit, view } = hook();

    act(() => {
      view.result.current.preview({ maskColor: '#112233' });
      view.result.current.preview({ maskColor: '#223344' });
    });

    expect(commit).not.toHaveBeenCalled();
  });

  /** 不提交不等于看不见：屏幕上必须当场跟着变，那正是用户要的「实时调整」。 */
  it('预览期间根节点上那一格当场跟着变', () => {
    const { view } = hook();

    act(() => {
      view.result.current.preview({ maskColor: '#112233' });
    });

    expect(rootMask()).toBe(
      `${hexToChannel('#112233')} / ${String(DEFAULT_OVERLAY.dark.maskOpacity)}`,
    );
    expect(view.result.current.value.maskColor).toBe('#112233');
  });

  it('提交一次，交的是整套动过的格子', () => {
    const { commit, view } = hook();

    act(() => {
      view.result.current.preview({ maskColor: '#112233' });
    });
    act(() => {
      view.result.current.settle({ maskColor: '#334455' });
    });

    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith({ maskColor: '#334455' });
  });

  /**
   * **动过的格子要累起来。** 先调颜色再调浓度时只交后一格的话，前一格在这次保存里
   * 就没了——而用户刚刚看着屏幕把它调好。
   */
  it('先后动了两格时，两格一起交出去', () => {
    const { commit, view } = hook();

    act(() => {
      view.result.current.settle({ maskColor: '#112233' });
    });
    act(() => {
      view.result.current.settle({ panelOpacity: 0.8 });
    });

    expect(commit).toHaveBeenLastCalledWith({ maskColor: '#112233', panelOpacity: 0.8 });
  });

  it('主题给的焦点原样带着走，不被这一节抹掉', () => {
    const { commit, view } = hook({ focusX: 0.14, safeArea: 'left' });

    act(() => {
      view.result.current.settle({ panelOpacity: 0.8 });
    });

    expect(commit).toHaveBeenCalledWith({ focusX: 0.14, safeArea: 'left', panelOpacity: 0.8 });
  });

  /** 「恢复默认」撤的是这三格，交的是剩下那张表；一格不剩时交 `undefined`。 */
  it('恢复默认撤掉三格，把根节点上那两格一并撤干净', () => {
    const { commit, view } = hook({ maskColor: '#112233', panelOpacity: 0.8 });

    act(() => {
      view.result.current.reset();
    });

    expect(commit).toHaveBeenCalledWith(undefined);
    expect([
      rootMask(),
      document.documentElement.style.getPropertyValue('--surface-veil-opacity'),
    ]).toEqual(['', '']);
    expect(view.result.current.touched).toBe(false);
  });

  it('一格都没设过时 touched 是假的——那时没有任何东西可恢复', () => {
    expect(hook().view.result.current.touched).toBe(false);
    expect(hook({ maskOpacity: 0.3 }).view.result.current.touched).toBe(true);
    // 焦点不算「设过叠加」：它不是这一节管的东西。
    expect(hook({ focusX: 0.2 }).view.result.current.touched).toBe(false);
  });

  /**
   * **外面换了皮肤，草稿要跟上。** 否则用户换了一张壁纸、屏幕已经是那一张的设置，
   * 而滑块还停在上一张那一档——数与眼前的界面不是一回事。
   */
  it('外面那份变了时草稿跟上', () => {
    const commit = vi.fn();
    const view = renderHook(({ composition }) => useLiveOverlay(composition, 'dark', commit), {
      initialProps: { composition: { maskOpacity: 0.3 } as { maskOpacity?: number } },
    });

    act(() => {
      view.result.current.preview({ maskOpacity: 0.4 });
    });
    view.rerender({ composition: { maskOpacity: 0.9 } });

    expect(view.result.current.value.maskOpacity).toBe(0.9);
  });
});

/**
 * **调这三格的时候，设置浮层要让开。**
 *
 * 它是一张居中的大面，把身后的工作区挡掉大半——而这三格改的正是身后那一片。
 * 用户报的是「看不到效果」。
 *
 * 判据落在**根节点上那个标记在不在**，不落在浮层被画成什么样：淡到多少是样式的事，
 * 而「现在正在调、请让开」是一个状态，它只该有一处说了算。
 */
describe('调参期间让开', () => {
  const tuning = () => document.documentElement.dataset.overlayTuning;

  it('预览期间挂上标记', () => {
    const { view } = hook();

    act(() => {
      view.result.current.preview({ maskOpacity: 0.3 });
    });

    expect(tuning()).toBe('on');
  });

  it('松手之后撤掉', () => {
    const { view } = hook();

    act(() => {
      view.result.current.preview({ maskOpacity: 0.3 });
    });
    act(() => {
      view.result.current.settle({ maskOpacity: 0.3 });
    });

    expect(tuning()).toBeUndefined();
  });

  it('恢复默认之后也撤掉', () => {
    const { view } = hook();

    act(() => {
      view.result.current.preview({ maskOpacity: 0.3 });
    });
    act(() => {
      view.result.current.reset();
    });

    expect(tuning()).toBeUndefined();
  });

  /* 拖到一半把设置关掉（或换了张皮肤把这一节撤掉），标记不许留在根上。 */
  it('这一节被撤掉时也撤掉', () => {
    const { view } = hook();

    act(() => {
      view.result.current.preview({ maskOpacity: 0.3 });
    });
    view.unmount();

    expect(tuning()).toBeUndefined();
  });
});

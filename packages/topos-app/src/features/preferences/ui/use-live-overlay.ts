import { useEffect, useRef, useState } from 'react';

import { type SkinComposition } from '@/shared/theme/skin.js';
import {
  applyOverlay,
  resolveOverlay,
  type WallpaperOverlay,
} from '@/shared/theme/wallpaper-overlay.js';
import { type ColorScheme } from '@/shared/theme/theme.js';

/** 用户真动过的那几格。**没动过的不出现在这里**，缺省由 `resolveOverlay` 补。 */
export type OverlayDraft = Partial<WallpaperOverlay>;

/** 叠加那三格里，用户设过的那些。焦点与安全区不属于这一节，原样留在表上。 */
const OVERLAY_KEYS = ['maskColor', 'maskOpacity', 'panelOpacity'] as const;

/**
 * 一组**拖着看得见、松手才落盘**的叠加控件。
 *
 * ## 为什么不是防抖，也不是每 tick 都推
 *
 * 本仓刚栽过一次同形的：外观里那两个字体框是 `onChange` 直接 `dispatch`，每一次按键
 * 都触发两件重活——整页重写 `:root` 并重绘，以及 `useAppearanceSync` 往盘上推一次
 * （提交 `39656914`，理由写在 `use-committed-text.ts`）。滑块比那个还密：一次拖动是
 * 几十到上百个 `change`，而这里每一次「推」都是一条 `desktop.skin.save`，带着整张
 * 壁纸的 data URL。
 *
 * 但这一格与字体那一格有一处**关键的不同**：拖到一半的浓度是一个**完全合法、而且
 * 正是用户想看的值**。所以判据不能照抄「敲完才生效」——那样这个控件就成了「拖完
 * 松手再看」，而用户原话要的是「我来实时调整」。
 *
 * 于是拆成两件事：
 *
 *  - **拖动期间只写根节点上那两格 CSS 变量**（`applyOverlay`）。屏幕当场变，
 *    React 这一侧只有这一节自己重渲染，不经 reducer、不落盘、不动整页。
 *  - **松手才提交**（`settle`）。一次拖动落盘一次。
 *
 * 判据因此是「拖动期间一次都不推」，不是「少推几次」——防抖压得了轮数，压不住
 * 「这一路上每一帧都可能被存下来」。
 *
 * ## 为什么只交用户动过的那几格
 *
 * 拖了面板那一格就把遮罩也一起写成缺省的话，用户切一次明暗会发现遮罩颜色不跟着换了
 * ——而他明明没碰过它。所以草稿是 `Partial`：动过哪一格才有哪一格，其余由样式表接管。
 *
 * ## 外面改了怎么办
 *
 * 换一张壁纸、模型改了主题都会从外面换掉这一套。判据用**「外面那份变没变」**
 * （`seen`），与 `use-committed-text.ts` 逐字同一条：拖动期间外面那份压根不动
 * （这正是本 hook 的效果），所以草稿不会被自己的拖动冲掉。
 */
export function useLiveOverlay(
  composition: SkinComposition | undefined,
  scheme: ColorScheme,
  commit: (next: SkinComposition | undefined) => void,
): {
  readonly value: WallpaperOverlay;
  readonly touched: boolean;
  readonly preview: (patch: OverlayDraft) => void;
  readonly settle: (patch: OverlayDraft) => void;
  readonly reset: () => void;
} {
  const outside = draftOf(composition);
  const [draft, setDraft] = useState<OverlayDraft>(outside);
  const seen = useRef(JSON.stringify(outside));
  const key = JSON.stringify(outside);
  if (seen.current !== key) {
    /* 渲染期间同步派生状态：React 对「props 变了要跟着改 state」给的就是这条路子。 */
    seen.current = key;
    setDraft(outside);
  }
  const paint = (next: OverlayDraft, tuning: boolean): void => {
    setDraft(next);
    applyOverlay(document.documentElement, next, scheme);
    markTuning(tuning);
  };
  /* 拖到一半把设置关掉、或换了张皮肤把这一节撤掉，标记不许留在根上。 */
  useEffect(
    () => () => {
      markTuning(false);
    },
    [],
  );
  return {
    value: resolveOverlay(draft, scheme),
    touched: Object.keys(draft).length > 0,
    preview: (patch) => {
      paint({ ...draft, ...patch }, true);
    },
    settle: (patch) => {
      const next = { ...draft, ...patch };
      paint(next, false);
      commit(compositionWith(composition, next));
    },
    reset: () => {
      paint({}, false);
      commit(compositionWith(composition, {}));
    },
  };
}

function draftOf(composition: SkinComposition | undefined): OverlayDraft {
  const row = (composition ?? {}) as Record<string, unknown>;
  const picked: Record<string, unknown> = {};
  for (const field of OVERLAY_KEYS) {
    if (row[field] !== undefined) {
      picked[field] = row[field];
    }
  }
  return picked as OverlayDraft;
}

/**
 * 把这一节的三格并回整张表。**焦点与安全区原样带上**——主题作者给的构图与用户调的
 * 叠加住在同一张表上，整表覆盖的话，模型刚配好的焦点会在用户拖一下滑块时消失。
 *
 * 并完一格不剩时交 `undefined`，而不是一张空表：落盘那一侧判「主题给了没给」看的
 * 就是「有没有这个键」。
 */
function compositionWith(
  composition: SkinComposition | undefined,
  overlay: OverlayDraft,
): SkinComposition | undefined {
  const merged: SkinComposition = {
    ...(composition?.focusX === undefined ? {} : { focusX: composition.focusX }),
    ...(composition?.focusY === undefined ? {} : { focusY: composition.focusY }),
    ...(composition?.safeArea === undefined ? {} : { safeArea: composition.safeArea }),
    ...overlay,
  };
  return Object.keys(merged).length === 0 ? undefined : merged;
}

/**
 * **调这三格的时候，设置浮层要让开。**
 *
 * 它是一张居中的大面，把身后的工作区挡掉大半，而这三格改的正是身后那一片——
 * 不让开就等于「调着一样东西却看不见它」。
 *
 * 标记挂在根节点上，怎么让开由样式说了算（`theme-center.module.css`）。
 * **这里只说「现在正在调」这一件事**：淡到多少、要不要动画、减少动态效果时怎么退化，
 * 都是那一侧的决定，摊到两处就会出现"标记在、但没人让"或者反过来。
 */
function markTuning(on: boolean): void {
  if (on) {
    document.documentElement.dataset.overlayTuning = 'on';
    return;
  }
  delete document.documentElement.dataset.overlayTuning;
}

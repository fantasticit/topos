import { useEffect, useState } from 'react';

import { watchWindowMaximized, type WindowControlGlobals } from './window-controls.js';

/**
 * 窗口此刻是不是最大化。
 *
 * **不在点击回调里翻本地布尔。** 双击标题栏、`Win` + `↑`、拖到屏幕顶边吸附、外接
 * 显示器插拔重排都会改变这个状态，它们一律不经过界面；只认自己那颗按钮的话，状态从
 * 第一次外力介入起就是错的，而且再也回不来。这里订阅系统的尺寸变化，每次重新去问，
 * 判据只有 `isMaximized()` 一处。
 *
 * 兜底是 `false`：问不出来时中间那颗停在「最大化」。反过来把「还原」画在一个没最大化的
 * 窗口上，点下去什么都不会发生——那才是说不通的那一档。
 */
export function useWindowMaximized(): boolean {
  const [maximized, setMaximized] = useState(false);
  useEffect(
    () => watchWindowMaximized(window as unknown as WindowControlGlobals, setMaximized),
    [],
  );
  return maximized;
}

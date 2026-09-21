import { Tooltip } from 'antd';
import type { ReactElement } from 'react';

import {
  isTauriRuntime,
  resolveWindowChrome,
  type TauriGlobals,
} from '@/platform/desktop/window-chrome.js';

/** 收起态那一列图标按钮的宽度（`sidebar.module.css` 把它们钉成 40×40）。 */
const COLLAPSED_ICON_PX = 40;

/** 越过分隔线之后还要留的缝。再窄就读成"气泡贴在线上"。 */
const DIVIDER_GAP_PX = 8;

/**
 * 收起态侧栏那一列图标的名字提示要往右让多少。
 *
 * **气泡必须整个落在分隔线的右边。** antd 的 `placement="right"` 缺省把气泡贴着触发
 * 元素的外框摆，而侧栏收起后右边框占的正好是最后一个像素——实测（收起宽 64）气泡左沿
 * 落在 x = 63，与那条分隔线逐像素重合：屏幕上就是一条竖线从气泡的箭头里穿过去
 *（用户报的「右边框和按钮交叉」）。
 *
 * **这个数是替换 antd 的缺省值，不是叠加上去的**——实测传 `offset: [8, 0]` 之后气泡
 * 左沿从 63 退到 59，反而更往左：antd 给 `placement="right"` 的缺省 `offset` 就是
 * `[12, 0]`，自己传一个就把它整个换掉了。
 *
 * **它得跟着收起宽度算，不能写死。** 图标按钮在这条栏里居中，所以栏每宽 1px，
 * 分隔线右移 1px 而按钮右沿只右移 0.5px——缝以每像素半格的速度被吃掉。写死 20 的话，
 * 收起宽从 64 抬到 78（macOS 那一档要盖住红绿灯）之后缝只剩 1px，用户报过的那个现象
 * 贴着就回来了。
 *
 *   offset = 分隔线(W) − 按钮右沿((W + 40) / 2) + 缝(8)
 *
 * 代进去：W = 64 得 20（与从前写死那个数逐字相同，非 macOS 上一个像素不变），
 * W = 78 得 27。
 */
function clearanceOf(collapsedWidthPx: number): number {
  return collapsedWidthPx - (collapsedWidthPx + COLLAPSED_ICON_PX) / 2 + DIVIDER_GAP_PX;
}

export function SidebarTooltip(props: {
  readonly active: boolean;
  readonly title: string;
  readonly children: ReactElement;
}) {
  const chrome = resolveWindowChrome({
    userAgent: window.navigator.userAgent,
    inTauri: isTauriRuntime(window as unknown as TauriGlobals),
  });
  return (
    <Tooltip
      title={props.active ? props.title : undefined}
      placement="right"
      align={{ offset: [clearanceOf(chrome.collapsedSidebarPx), 0] }}
      mouseEnterDelay={0}
    >
      {props.children}
    </Tooltip>
  );
}

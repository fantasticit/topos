import { Tooltip } from 'antd';
import type { ReactElement } from 'react';

/**
 * 收起态侧栏那一列图标的名字提示。
 *
 * **它必须整个落在分隔线的右边。** antd 的 `placement="right"` 缺省把气泡贴着触发元素
 * 的外框摆，而侧栏收起后是 64px 宽、右边框占的正好是第 63 到 64 个像素——实测气泡左沿
 * 落在 x = 63，与那条分隔线逐像素重合：屏幕上就是一条竖线从气泡的箭头里穿过去
 * （用户报的「右边框和按钮交叉」）。
 *
 * 所以这一档要往右让开一段。**这个数是替换 antd 的缺省值，不是叠加上去的**——实测
 * 传 `offset: [8, 0]` 之后气泡左沿从 63 退到 59，反而更往左：antd 给 `placement="right"`
 * 的缺省 `offset` 就是 `[12, 0]`，自己传一个就把它整个换掉了。
 *
 * 20 的来历：图标按钮右沿在 51.5（收起宽 64、按钮 40，两边各让 11.5），
 * 而气泡左沿 ≈ 按钮右沿 + offset。要整个越过 64 那条线还剩一段看得出来的缝，
 * 就得 12.5（越过分隔线）+ 7.5（缝）= 20。
 */
const COLLAPSED_SIDEBAR_CLEARANCE = 20;

export function SidebarTooltip(props: {
  readonly active: boolean;
  readonly title: string;
  readonly children: ReactElement;
}) {
  return (
    <Tooltip
      title={props.active ? props.title : undefined}
      placement="right"
      align={{ offset: [COLLAPSED_SIDEBAR_CLEARANCE, 0] }}
      mouseEnterDelay={0}
    >
      {props.children}
    </Tooltip>
  );
}

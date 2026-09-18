/**
 * **收起态侧栏的名字提示要整个落在分隔线右边。**
 *
 * 用户原话：「侧边栏收起时，右边框和按钮交叉。」
 *
 * 实测（Chrome 1440×900，侧栏收起，指到「新建任务」那一格）：侧栏宽 64、右边框占第
 * 63 到 64 个像素，而 antd 缺省摆出来的气泡**左沿正好落在 x = 63**——那条竖线从气泡
 * 的箭头里穿过去。图标按钮本身没有被穿（它的右沿在 51.5，离边框还有 11.5px），
 * 穿的是那枚写着「新建任务」的圆角气泡。
 *
 * **让开的量是替换 antd 的缺省，不是叠加。** 先传了 `offset: [8, 0]`，气泡左沿从 63
 * 退到 **59**，反而更往左——antd 给 `placement="right"` 的缺省 `offset` 就是 `[12, 0]`，
 * 自己传一个就把它整个换掉了。改到 20 之后实测左沿在 71，整个越过 64 那条线。
 *
 * 判据落在**传下去的那个值**上：jsdom 不做布局，`getBoundingClientRect` 全是 0，
 * 在这里断"气泡摆在哪儿"只能断出假绿。几何由实机截图说。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** antd 的 `Tooltip` 不把 `align` 落到 DOM 上，只能在这一层把它接下来看。 */
const seen: { align?: unknown; placement?: unknown } = {};

vi.mock('antd', () => ({
  Tooltip: (props: {
    readonly align?: unknown;
    readonly placement?: unknown;
    readonly children: React.ReactNode;
  }) => {
    seen.align = props.align;
    seen.placement = props.placement;
    return <div data-tooltip-host="">{props.children}</div>;
  },
}));

const { SidebarTooltip } = await import('@/app/shell/SidebarTooltip.js');

afterEach(cleanup);

/** antd 给 `placement="right"` 的缺省横向让位量。实测：气泡左沿因此落在分隔线上。 */
const ANTD_DEFAULT_OFFSET = 12;

describe('收起态侧栏的名字提示', () => {
  it('横向让位量大于 antd 的缺省值，好越过侧栏那条分隔线', () => {
    render(
      <SidebarTooltip active title="新建任务">
        <span />
      </SidebarTooltip>,
    );

    const align = seen.align as { readonly offset?: readonly number[] } | undefined;

    expect(seen.placement).toBe('right');
    expect(align?.offset?.[0]).toBeGreaterThan(ANTD_DEFAULT_OFFSET);
    // 纵向不动：气泡仍与那一格图标对齐。
    expect(align?.offset?.[1]).toBe(0);
  });
});

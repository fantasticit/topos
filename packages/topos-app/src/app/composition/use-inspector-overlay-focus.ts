import { useEffect, useRef } from 'react';

/** 摊到工作区与对话列上的两组属性。 */
export interface InspectorOverlayProps {
  /** 写在 `.workArea` 上：覆盖层的几何只读这一个属性（`layout.module.css`）。 */
  readonly workArea: { readonly 'data-inspector-overlay': 'true' | 'false' };
  /** 写在对话列上：覆盖时 `{ inert: true }`，否则空对象。 */
  readonly column: { readonly inert?: true };
}

/**
 * 当前焦点是否「无主」：落在 `body` 上（原先那个元素被卸掉了），或仍在侧边栏里。
 * 只有这两种情况才把焦点还给开关——用户已经把焦点带去别处（比如侧栏导航）时不抢。
 */
function focusIsUnclaimed(): boolean {
  const active = document.activeElement;
  return (
    active === null || active === document.body || active.closest('[data-preview-column]') !== null
  );
}

/**
 * 窄屏覆盖层的**唯一判据**，以及焦点的进出。
 *
 * 覆盖不覆盖只在这里判一次（React 侧的 `compact`），然后同时下发给 CSS（覆盖层几何）与
 * 对话列（`inert`）。CSS 若另读媒体查询，断点那一像素上两边会不一致：媒体查询读小数
 * 视口宽、`innerWidth` 取整，于是对话列被摘出键盘序列却仍然看得见。
 *
 * 覆盖层打开时对话列被挂上 `inert`，而打开它的那枚开关（对话页的标题栏）就在对话列里
 * ——焦点留在一个被摘出的元素上等于没有焦点。所以打开时把焦点交给覆盖层里选中的标签；
 * 关闭时还给开关。
 *
 * **还焦点必须等 `inert` 摘掉之后**：`close()` 自己那一句 `focus()` 跑在重渲染之前，
 * 那时对话列仍是 `inert`，调用静默失效。这里是 effect，提交之后才跑，属性已经撤了。
 * 宽屏两列并排时两边都看得见，不挂 `inert`、也不动焦点。
 */
export function useInspectorOverlayFocus(
  visible: boolean,
  compact: boolean,
): InspectorOverlayProps {
  const covering = visible && compact;
  const wasCovering = useRef(false);
  useEffect(() => {
    if (covering) {
      document
        .querySelector<HTMLElement>('[data-preview-column] [role="tab"][aria-selected="true"]')
        ?.focus();
    } else if (wasCovering.current && focusIsUnclaimed()) {
      document.querySelector<HTMLElement>('[data-inspector-toggle]')?.focus();
    }
    wasCovering.current = covering;
  }, [covering]);
  return covering
    ? { workArea: { 'data-inspector-overlay': 'true' }, column: { inert: true } }
    : { workArea: { 'data-inspector-overlay': 'false' }, column: {} };
}

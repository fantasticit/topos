import { useEffect, useRef } from 'react';

/**
 * 窄屏覆盖层的焦点进出。
 *
 * 覆盖层打开时对话列被挂上 `inert`，而打开它的那枚开关（对话页的标题栏）就在对话列里
 * ——焦点留在一个被摘出的元素上等于没有焦点。所以打开时把焦点交给覆盖层里选中的标签；
 * 关闭时还给开关。
 *
 * **还焦点必须等 `inert` 摘掉之后**：`close()` 自己那一句 `focus()` 跑在重渲染之前，
 * 那时对话列仍是 `inert`，调用静默失效。这里是 effect，提交之后才跑，属性已经撤了。
 * 宽屏两列并排时两边都看得见，不挂 `inert`、也不动焦点。
 *
 * 返回值是要摊到对话列上的属性：覆盖时 `{ inert: true }`，否则空对象。
 */
export function useInspectorOverlayFocus(
  visible: boolean,
  compact: boolean,
): { readonly inert?: true } {
  const covering = visible && compact;
  const wasCovering = useRef(false);
  useEffect(() => {
    if (covering) {
      document
        .querySelector<HTMLElement>('[data-preview-column] [role="tab"][aria-selected="true"]')
        ?.focus();
    } else if (wasCovering.current) {
      document.querySelector<HTMLElement>('[data-inspector-toggle]')?.focus();
    }
    wasCovering.current = covering;
  }, [covering]);
  return covering ? { inert: true } : {};
}

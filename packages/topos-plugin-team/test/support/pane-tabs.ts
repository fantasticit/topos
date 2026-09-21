/**
 * **智能体页那一行页签的定位口。**
 *
 * 页签由 `data-tab` 找，不由可访问名找：标签上还挂着数量（「Agent 22」），
 * 按名字匹配会把一条骨架用例绑死在"今天这一屏上有几个 Agent"上。
 *
 * 为什么不用 `getByRole('tab', …)`：用例环境里 `getBoundingClientRect` 是桩
 * （`test/surface-setup.ts` 统一返回同一个盒子），rc-tabs 量不出宽度，
 * 折叠与否不稳定。定时任务那一屏的用例也是这么找的。
 */
export type PaneTab = 'catalog' | 'teams' | 'external';

export function paneTab(tab: PaneTab): HTMLElement {
  const node = document.querySelector(`[data-tab="${tab}"]`);
  if (!(node instanceof HTMLElement)) {
    throw new Error(`找不到页签：${tab}`);
  }
  return node;
}

/** 这一刻标题右边那枚动作属于哪一档；一枚都没摆时是 `null`。 */
export function paneActionKey(): string | null {
  const node = document.querySelector('[data-pane-action]');
  return node === null ? null : node.getAttribute('data-pane-action');
}

/**
 * **桌面端要像个应用，不像一张网页。**
 *
 * 两件事最容易露馅：`⌘A` 把整屏的按钮文字、侧栏、页脚一起选蓝；右键弹出的是浏览器
 * 的「重新加载 / 检查」。原生应用两样都不会发生。
 *
 * ## 只在桌面壳里做
 *
 * 判据复用 `window-chrome.ts` 的 `isTauriRuntime`——这两件事本来就是同一件（"窗口壳
 * 长什么样"），各写一个"在不在 Tauri 里"的判断迟早漂移成两个答案。网页部署那一路
 * 一个字都不改：在浏览器里禁掉右键和选择，是网页最讨厌的那种行为。
 *
 * ## 不是一刀切
 *
 * **内容仍然要选得中**：模型的回复、代码块、诊断里的报错，用户就是要复制它们。
 * 所以这里只关"外壳"，真正的正文由 CSS 那一侧显式开回来（`[data-selectable]`，
 * 见 `tokens.css`）。右键同理：在输入框与可选正文上放行，否则连"复制"都点不到。
 */

import { isTauriRuntime, type TauriGlobals } from './window-chrome.js';

/** 挂上之后界面按原生应用的规矩走；返回撤销句柄。 */
export function applyNativeChrome(win: Window): () => void {
  if (!isTauriRuntime(win as unknown as TauriGlobals)) {
    return () => undefined;
  }
  const doc = win.document;
  doc.documentElement.dataset.nativeChrome = 'on';
  const onContextMenu = (event: Event): void => {
    if (allowsContextMenu(event.target)) {
      return;
    }
    event.preventDefault();
  };
  doc.addEventListener('contextmenu', onContextMenu);
  return () => {
    doc.removeEventListener('contextmenu', onContextMenu);
    delete doc.documentElement.dataset.nativeChrome;
  };
}

/**
 * 这一处该不该保留系统右键。
 *
 * **输入框与可选正文要保留**：那上面的右键菜单是"剪切 / 复制 / 粘贴"，禁掉等于
 * 让用户没法用鼠标复制模型写的东西——为了像原生而砍掉一个真在用的功能，是本末倒置。
 *
 * `closest` 而不是只看事件靶子：点在代码块里的某个 `<span>` 上时，靶子是那个
 * span，可选这件事写在它的祖先上。
 */
function allowsContextMenu(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  return target.closest('input, textarea, [contenteditable="true"], [data-selectable]') !== null;
}

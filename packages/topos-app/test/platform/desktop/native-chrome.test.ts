/**
 * **桌面端不许露出网页的痕迹，但也不许因此砍掉真在用的功能。**
 *
 * 两条一起成立才算对：
 *
 *  - 外壳上的右键不弹浏览器菜单（「重新加载 / 检查」出现在一个应用里就是穿帮）；
 *  - **输入框与正文上的右键照旧**——那上面是"剪切 / 复制 / 粘贴"，禁掉等于让用户
 *    没法用鼠标复制模型写的东西。为了像原生而砍掉一个真功能是本末倒置。
 *
 * 还有第三条：**浏览器里一个字都不改**。在网页上禁右键、禁选择是最招人烦的行为，
 * 而这套东西的理由（"要像个应用"）在网页上根本不成立。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { applyNativeChrome } from '@/platform/desktop/native-chrome.js';

const undo: (() => void)[] = [];

afterEach(() => {
  for (const off of undo.splice(0)) {
    off();
  }
  delete (globalThis as { __TAURI__?: unknown }).__TAURI__;
  document.body.innerHTML = '';
});

function asShell(): void {
  (globalThis as { __TAURI__?: unknown }).__TAURI__ = { core: {} };
}

function rightClickOn(node: Element): boolean {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  node.dispatchEvent(event);
  return event.defaultPrevented;
}

describe('桌面壳里的原生观感', () => {
  it('外壳上的右键被拦下', () => {
    asShell();
    undo.push(applyNativeChrome(window));
    document.body.innerHTML = '<div data-tauri-drag-region id="chrome">标题栏</div>';

    expect(rightClickOn(document.getElementById('chrome') as Element)).toBe(true);
  });

  it('输入框上的右键照旧——否则连复制粘贴都点不到', () => {
    asShell();
    undo.push(applyNativeChrome(window));
    document.body.innerHTML = '<textarea id="box"></textarea>';

    expect(rightClickOn(document.getElementById('box') as Element)).toBe(false);
  });

  /** 可选正文里点在子元素上时，可选这件事写在祖先上——靠 `closest` 找。 */
  it('可选正文里的右键照旧，点在子元素上也算', () => {
    asShell();
    undo.push(applyNativeChrome(window));
    document.body.innerHTML =
      '<article data-selectable><pre><span id="tok">const</span></pre></article>';

    expect(rightClickOn(document.getElementById('tok') as Element)).toBe(false);
  });

  it.each([
    '<section><h2 id="target">页面标题</h2></section>',
    '<article><p id="target">插件说明</p></article>',
    '<div data-preview-text><pre><span id="target">const value = 1;</span></pre></div>',
    '<div data-monaco-preview><div id="target">编辑器内容</div></div>',
  ])('普通内容与文件预览保留右键：%s', (html) => {
    asShell();
    undo.push(applyNativeChrome(window));
    document.body.innerHTML = html;
    expect(rightClickOn(document.getElementById('target') as Element)).toBe(false);
  });

  it('只有无选区的操作控件拦截右键，现有文本选区仍可复制', () => {
    asShell();
    undo.push(applyNativeChrome(window));
    document.body.innerHTML = '<button id="target">事项标题</button>';
    const target = document.getElementById('target') as Element;
    expect(rightClickOn(target)).toBe(true);
    const range = document.createRange();
    range.selectNodeContents(target);
    window.getSelection()?.addRange(range);
    expect(rightClickOn(target)).toBe(false);
    window.getSelection()?.removeAllRanges();
  });

  it('挂上之后根节点带着标记，样式那一侧靠它开关', () => {
    asShell();
    undo.push(applyNativeChrome(window));

    expect(document.documentElement.dataset.nativeChrome).toBe('on');
  });

  /** **浏览器里什么都不做**：网页上禁右键禁选择是最招人烦的行为。 */
  it('不是桌面壳时一个字都不改', () => {
    undo.push(applyNativeChrome(window));
    document.body.innerHTML = '<div id="chrome">侧栏</div>';

    expect(document.documentElement.dataset.nativeChrome).toBeUndefined();
    expect(rightClickOn(document.getElementById('chrome') as Element)).toBe(false);
  });

  it('撤销之后拦截与标记都收走', () => {
    asShell();
    const off = applyNativeChrome(window);
    off();
    document.body.innerHTML = '<div id="chrome">侧栏</div>';

    expect(document.documentElement.dataset.nativeChrome).toBeUndefined();
    expect(rightClickOn(document.getElementById('chrome') as Element)).toBe(false);
  });
});

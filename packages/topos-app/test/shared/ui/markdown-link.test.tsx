/**
 * **markdown 里的链接必须是链接。**
 *
 * Streamdown 2.5 把 `[文字](url)` 渲染成一个 **`<button>`**，不是 `<a>`：
 *
 * ```html
 * <button class="… text-primary underline" data-streamdown="link" type="button">文字</button>
 * ```
 *
 * 两个现象是同一个根因的两半：
 *
 *  1. **样子不对**：那串类名是 Tailwind（`text-primary` / `underline` / `font-medium`），
 *     而本仓没有 Tailwind——它们一条都不生效，链接于是长得和正文一样，看不出可点。
 *     `streamdown/styles.css` 补不了这个：那个文件只有 499 字节，全是动画关键帧。
 *  2. **点了弹窗**：既然是按钮，点击走的是 Streamdown 自己的处理，最终 `window.open(url,
 *     '_blank')`——在桌面壳的 webview 里那是**新开一个窗口**。
 *
 * 还有第三条不那么显眼但更要紧的：`<button>` 不是链接，于是**右键没有「复制链接地址」、
 * 中键点不开新标签、键盘焦点读出来是"按钮"而不是"链接"**。这些不是样式问题，
 * 是语义丢了。
 *
 * 判据钉在**结构与语义**（是不是 `a`、有没有 `href`），不钉文案也不钉类名。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';
import { MarkdownLink } from '@/shared/ui/MentionText.js';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src');

afterEach(cleanup);

async function renderMd(text: string) {
  const view = render(<MarkdownBody text={text} live={false} />);
  await waitFor(() => {
    expect(view.container.innerHTML.length).toBeGreaterThan(4);
  });
  return view;
}

describe('markdown 链接', () => {
  it('渲染成真正的 a，带 href', async () => {
    const view = await renderMd('见 [Topos 文档](https://127.0.0.1/docs) 一节。');

    const anchor = view.container.querySelector('a');
    expect(anchor).not.toBeNull();
    expect(anchor?.getAttribute('href')).toBe('https://127.0.0.1/docs');
    expect(anchor?.textContent).toBe('Topos 文档');
  });

  it('不再是按钮——按钮没有「复制链接地址」，也不是链接语义', async () => {
    const view = await renderMd('见 [Topos 文档](https://127.0.0.1/docs) 一节。');

    expect(view.container.querySelector('button[data-streamdown="link"]')).toBeNull();
  });

  it('外链在新标签打开，且不把 opener 交出去', async () => {
    const view = await renderMd('[文档](https://127.0.0.1/docs)');
    const anchor = view.container.querySelector('a');

    expect(anchor?.getAttribute('target')).toBe('_blank');
    // `noopener` 不是可选项：不给的话新页面能通过 `window.opener` 反向操作本窗口。
    expect(anchor?.getAttribute('rel')).toContain('noopener');
    expect(anchor?.getAttribute('rel')).toContain('noreferrer');
  });

  it('带样式钩子，好让 markdown.css 认得出它', async () => {
    const view = await renderMd('[文档](https://127.0.0.1/docs)');

    expect(view.container.querySelector('a[data-md-link]')).not.toBeNull();
  });
});

/**
 * **空 href 那条守卫要直接测组件。**
 *
 * 走 markdown 那条路测不出来：`[文字]()` 这种输入 Streamdown 压根不产生链接节点，
 * 于是"守卫在不在"两种实现都绿——变异检验里把守卫整段删掉，六条用例一条都没红。
 * 断言因此挪到有区分力的这一层。
 *
 * 它不是假想的分支：流式输出时 `parseIncompleteMarkdown` 会先给出半截的链接节点，
 * 而一个 `href=""` 的 `<a>` 点下去会把**当前页**导航掉——这里是桌面应用的主视图。
 */
describe('残缺的链接不吐 a', () => {
  it('href 为空即退成纯文本', () => {
    const view = render(<MarkdownLink href="">文字</MarkdownLink>);

    expect(view.container.querySelector('a')).toBeNull();
    expect(view.container.textContent).toBe('文字');
  });

  it('href 只有空白同样退成纯文本', () => {
    const view = render(<MarkdownLink href="   ">文字</MarkdownLink>);

    expect(view.container.querySelector('a')).toBeNull();
  });

  it('根本没给 href 也不吐 a', () => {
    const view = render(<MarkdownLink>文字</MarkdownLink>);

    expect(view.container.querySelector('a')).toBeNull();
  });
});

describe('链接的样式由我们自己给', () => {
  it('markdown.css 里有一条认 data-md-link 的规则', () => {
    const css = readFileSync(path.join(srcDir, 'shared/ui/markdown.css'), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    );

    expect(css).toMatch(/\[data-md-link\]/);
    // 颜色必须走主题 token：写死一个蓝在暗色档下会糊在背景里。
    const at = css.indexOf('[data-md-link]');
    expect(css.slice(at, css.indexOf('}', at))).toMatch(/hsl\(var\(--/);
  });
});

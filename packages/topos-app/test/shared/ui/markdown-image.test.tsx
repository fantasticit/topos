/**
 * **图片按它在原文里的位置渲染，不按它的域名。**
 *
 * 现场是一份 GitHub README：三枚 shields.io 徽章写在同一行、各自包在链接里
 * （`[![status](…)](…) [![gender](…)](…) …`）。屏幕上它们各占一整行，**每一枚下面还
 * 挂着一个"下载图片"按钮**——Streamdown 把每张 `img` 都包进一层
 * `<div class="group relative my-4 inline-block" data-streamdown="image-wrapper">`，
 * 里面固定带一颗下载按钮。那层壳**不可配置**：`ControlsConfig` 只有 `table` / `code` /
 * `mermaid` 三档，图片不在其中。
 *
 * ## 判据
 *
 * **一张图片是"插图"还是"行内元素"，看它在原文里独不独占一段。**
 *
 *  - markdown 没有 `<figure>` 这种说法，作者唯一能表达的意图就是**摆放位置**：把图片
 *    夹在一行文字或一串同伴之间，说的就是"它是这一行的一部分"；让它独占一段，说的才是
 *    "这是一张要单独看的图"。
 *  - **不按尺寸判**：尺寸要等图片加载完才知道，据此换布局意味着每张图都先按一种形态画、
 *    再跳成另一种；一张加载失败的图还会因此改变自己的布局。解析期拿不到的信息不该进判据。
 *  - **更不按域名判**：`img.shields.io` 是个特例清单，自建徽章服务不认，同一个 CDN 上的
 *    真插图会被误伤。
 *
 * 下载按钮则是**一张都不留**：本仓没有 Tailwind，Streamdown 那批控件的类名全是死字符串
 * （`MarkdownBody.tsx` 里那段注释记着表格与全屏当初为什么被整个关掉），而图片这一档
 * 连关的开关都没有。接管 `img` 与当初接管 `a` 是同一步棋。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';

afterEach(cleanup);

const BADGES =
  '[![status](https://127.0.0.1/status.svg)](https://127.0.0.1/one) ' +
  '[![gender](https://127.0.0.1/gender.svg)](https://127.0.0.1/two) ' +
  '[![Followers](https://127.0.0.1/followers.svg)](https://127.0.0.1/three)';

async function draw(text: string) {
  const view = render(<MarkdownBody text={text} live={false} />);
  await waitFor(() => {
    expect(view.container.querySelector('.markdown-flow')?.childElementCount ?? 0).toBeGreaterThan(
      0,
    );
  });
  return view;
}

describe('markdown 里的图片', () => {
  it('同一行里的几枚徽章一枚都不算插图', async () => {
    const view = await draw(BADGES);

    const promoted = [...view.container.querySelectorAll('[data-md-image]')].filter(
      (one) => one.closest('[data-md-figure]') !== null,
    );
    expect(promoted).toHaveLength(0);
  });

  it('独占一段的插图按块渲染', async () => {
    const view = await draw('前一段。\n\n![架构图](https://127.0.0.1/diagram.png)\n\n后一段。');

    const image = view.container.querySelector('[data-md-image]');
    expect(image?.closest('[data-md-figure]')?.tagName.toLowerCase()).toBe('p');
  });

  it('独占一段但包在链接里的图片仍算插图', async () => {
    const view = await draw('[![封面](https://127.0.0.1/cover.png)](https://127.0.0.1/album)');

    const image = view.container.querySelector('[data-md-image]');
    expect(image?.closest('[data-md-figure]')?.tagName.toLowerCase()).toBe('p');
  });

  /**
   * **这一条是纯 CSS 那条路的墓碑。** `p > img:only-child` 里的 `:only-child` 只数元素、
   * 不数文本节点——这一段里图片左右都是字，它却是唯一的元素子节点，于是被判成插图、
   * 独占一行。判据挪进 `isFigureParagraph` 之后才认得出这一档。
   */
  it('夹在一句话中间的图片不算插图', async () => {
    const view = await draw('构建状态 ![status](https://127.0.0.1/status.svg) 目前正常。');

    const image = view.container.querySelector('[data-md-image]');
    expect(image?.closest('[data-md-figure]')).toBeNull();
  });

  it('图片不再被包进那层带下载按钮的壳', async () => {
    const view = await draw(BADGES);

    expect(view.container.querySelectorAll('[data-streamdown="image-wrapper"]')).toHaveLength(0);
    expect(view.container.querySelectorAll('button')).toHaveLength(0);
  });

  it('行内图片的父节点就是包着它的那个链接，中间不再多一层', async () => {
    const view = await draw(BADGES);

    const image = view.container.querySelector('img');
    expect(image?.parentElement?.tagName.toLowerCase()).toBe('a');
  });

  /**
   * 链接的那几条规则**全是给文字写的**（前景色、下划线、下划线颜色的过渡）。链接里
   * 只有一张图片时它们一条都落不到眼睛上：图片是原子行内盒，文字装饰穿不进去。
   * 于是一枚三百多像素宽的热区，悬停时**没有任何反馈**。
   *
   * 断言的是"悬停时有没有一条规则作用在这枚图片上"，不是它把图片变成什么样。
   */
  it('链接里的图片在悬停时有规则命中', async () => {
    const view = await draw(BADGES);

    const image = view.container.querySelector('img');
    const hovered = hoverSelectors(markdownCss()).filter((selector) => image?.matches(selector));
    expect(hovered.length).toBeGreaterThan(0);
  });

  it('链接自身仍有可见的键盘焦点规则', async () => {
    const view = await draw(BADGES);

    const link = view.container.querySelector('a');
    const focused = focusSelectors(markdownCss()).filter((selector) => link?.matches(selector));
    expect(focused.length).toBeGreaterThan(0);
  });
});

function markdownCss(): string {
  return readFileSync(path.resolve(process.cwd(), 'src/shared/ui/markdown.css'), 'utf8').replace(
    /\/\*[\s\S]*?\*\//gu,
    '',
  );
}

/** 把 `:hover` / `:focus-visible` 摘掉，好让 `matches()` 回答"这条规则的对象是不是它"。 */
function ruleSubjects(css: string, pseudo: string): string[] {
  return [...css.matchAll(/([^{}]+)\{[^{}]*\}/gu)]
    .flatMap(([, selector]) => (selector ?? '').split(','))
    .map((one) => one.trim())
    .filter((one) => one.includes(pseudo))
    .map((one) => one.replaceAll(pseudo, ''));
}

function hoverSelectors(css: string): string[] {
  return ruleSubjects(css, ':hover');
}

function focusSelectors(css: string): string[] {
  return ruleSubjects(css, ':focus-visible');
}

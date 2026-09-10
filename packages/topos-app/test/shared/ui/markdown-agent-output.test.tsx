/**
 * **外部程序写出来的正文，得按它自己的行来读。**
 *
 * 现场是一份 `Claude Code` 的执行卡：Agent 用一行 `════` 当分隔线，下一行是标题。
 * 屏幕上这三行挤成一行，横线与标题字互相压着；旁边还浮着一枚谁也说不清来路的复制按钮。
 *
 * 三条判据，都是**结构**，不是文案也不是颜色：
 *
 *  1. 单个换行必须是换行。CommonMark 把软换行折成一个空格——那条规矩是给手写文档定的，
 *     而模型与命令行程序输出里的换行**就是换行**。判据落在 `<br>` 上。
 *  2. 空围栏不该长出可点的复制按钮：没有内容可拷。判据落在按钮个数上。
 *  3. **代码块那身壳不许依赖调用方记得写 `data-md`。** 这正是现场那枚"孤立复制按钮"的
 *     来路：`markdown.css` 整份挂在 `[data-md]` 下，而外部 Agent 那张卡没有这个标记，
 *     于是按钮丢了绝对定位、自己占掉一行。判据是**这份样式表的选择器落不落得到
 *     `MarkdownBody` 自己的产物上**，不是"它长什么样"。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';

afterEach(cleanup);

/** 现场原文的形态：一行分隔线、一行标题、一行分隔线，中间没有空行。 */
const RULE = '═'.repeat(36);
const SEPARATED = `${RULE}\n【审查范围二】\n${RULE}\n正文第一句。`;

async function draw(text: string) {
  const view = render(<MarkdownBody text={text} live={false} />);
  await waitFor(() => {
    expect(view.container.querySelector('.markdown-flow')?.childElementCount ?? 0).toBeGreaterThan(
      0,
    );
  });
  return view;
}

describe('外部程序正文的渲染', () => {
  it('分隔线与紧跟其后的标题各占一行', async () => {
    const view = await draw(SEPARATED);

    const paragraph = view.container.querySelector('p');
    expect(paragraph?.querySelectorAll('br')).toHaveLength(3);
  });

  it('没有一个文本节点同时含着分隔线与它下一行的标题', async () => {
    const view = await draw(SEPARATED);

    const merged = [...view.container.querySelectorAll('p')].filter((node) =>
      [...node.childNodes].some(
        (child) =>
          child.nodeType === child.TEXT_NODE &&
          (child.textContent ?? '').includes(RULE) &&
          (child.textContent ?? '').includes('【审查范围二】'),
      ),
    );
    expect(merged).toHaveLength(0);
  });

  it('段落里的超长不可断行内容允许在任意字符处折行', () => {
    expect(wrapRuleOf(markdownCss(), 'p')).toBe('anywhere');
  });

  it('空围栏不长出复制按钮', async () => {
    const view = await draw('前文\n\n```\n```\n\n后文');

    expect(
      view.container.querySelectorAll('[data-streamdown="code-block-copy-button"]'),
    ).toHaveLength(0);
  });

  it('有内容的围栏照旧有一枚复制按钮', async () => {
    const view = await draw('```\nAssertionError: expected 67\n```');

    expect(
      view.container.querySelectorAll('[data-streamdown="code-block-copy-button"]'),
    ).toHaveLength(1);
  });

  /**
   * 现场那枚"孤立复制按钮"守在这里：调用方没写 `data-md`，样式表就够不着按钮，
   * 它于是从右上角掉回文档流、自己占掉一行。断言的是**选择器命不命中**。
   */
  it('代码块的样式规则落得到 MarkdownBody 自己的产物上', async () => {
    const view = await draw('```\nconst a = 1;\n```');

    const button = view.container.querySelector('[data-streamdown="code-block-copy-button"]');
    const matching = selectorsFor(markdownCss(), 'code-block-copy-button').filter((selector) =>
      button?.matches(selector),
    );
    expect(matching.length).toBeGreaterThan(0);
  });

  it('代码块正文的横向滚动壳同样落得到', async () => {
    const view = await draw('```\nconst a = 1;\n```');

    const body = view.container.querySelector('[data-streamdown="code-block-body"]');
    const matching = selectorsFor(markdownCss(), 'code-block-body').filter((selector) =>
      body?.matches(selector),
    );
    expect(matching.length).toBeGreaterThan(0);
  });
});

/**
 * 读样式表，**先把注释剥掉**：这份文件的注释里写着 `.line { display: block }` 这样的
 * 例子，带着它做规则切分会从那一行起整份错位。
 */
function markdownCss(): string {
  return readFileSync(path.resolve(process.cwd(), 'src/shared/ui/markdown.css'), 'utf8').replace(
    /\/\*[\s\S]*?\*\//gu,
    '',
  );
}

/** 从样式表里挑出提到某个 Streamdown 钩子的那些选择器，逐条拿去和真实节点对。 */
function selectorsFor(css: string, hook: string): string[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
    .flatMap(([, selector]) => (selector ?? '').split(','))
    .map((one) => one.trim())
    .filter((one) => one.includes(hook) && !one.startsWith('@') && !one.startsWith('/*'));
}

/** 段落上那条折行规则的取值。守的是"有没有开"，不是某个具体色号或字号。 */
function wrapRuleOf(css: string, tag: string): string | undefined {
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    const hit = (selector ?? '')
      .split(',')
      .map((one) => one.trim())
      .some((one) => one.endsWith(tag) || one.includes(`${tag},`) || one.includes(`${tag})`));
    const wrap = /overflow-wrap:\s*([a-z-]+)/u.exec(body ?? '');
    if (hit && wrap) {
      return wrap[1];
    }
  }
  return undefined;
}

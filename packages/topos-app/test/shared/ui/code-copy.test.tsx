/**
 * **代码块要有复制按钮。**
 *
 * 转录那一层的「复制」拷的是**整轮回复**，而用户要的常常是其中一段代码——
 * 现在只能手动拖选，而代码块自带横向滚动，长行拖不全。
 *
 * 不开 Streamdown 自带的 `controls`：它按 Tailwind 排版，本仓没有 Tailwind，
 * 开出来是一排没有边框没有间距的裸按钮（`MarkdownBody.tsx` 里那段注释写着这件事，
 * 也是当初关掉它的原因）。所以自己画一个，与 `MarkdownLink` 同一条路。
 *
 * 判据是**行为**：按钮在不在、点了有没有把这段代码交给剪贴板、拷的是不是源码本身
 * （不是带行号或高亮标记的渲染结果）。不断言文案与图标。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';

let copied: string[] = [];

beforeEach(() => {
  copied = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: vi.fn(async (text: string) => {
        copied.push(text);
      }),
    },
  });
});

afterEach(cleanup);

/**
 * 等按钮本身出现，**不等 `[data-streamdown="code-block"]` 那层壳**：
 * 那层壳由 Shiki 高亮插件异步建出来，jsdom 里跑不到（实测产物里只有 `<code>` 与按钮）。
 * 拿它当等待条件的话，测的就变成"高亮在不在"，而不是"复制按钮在不在"。
 */
async function renderCode(text: string) {
  const view = render(<MarkdownBody text={text} live={false} />);
  await waitFor(() => {
    expect(
      view.container.querySelector('[data-streamdown="code-block-copy-button"]'),
    ).not.toBeNull();
  });
  return view;
}

const SNIPPET = '```ts\nconst a = 1;\nconst b = 2;\n```';

describe('代码块的复制按钮', () => {
  it('每个代码块都有一个', async () => {
    const view = await renderCode(SNIPPET);

    expect(
      view.container.querySelector('[data-streamdown="code-block-copy-button"]'),
    ).not.toBeNull();
  });

  it('点它把这段代码交给剪贴板', async () => {
    const view = await renderCode(SNIPPET);

    await userEvent.click(
      view.container.querySelector('[data-streamdown="code-block-copy-button"]') as Element,
    );

    await waitFor(() => {
      // 尾部换行**留着**：那是 Streamdown 的行为，也是对的——粘进编辑器时
      // 光标落在新的一行，而不是接在最后一句代码屁股后面。
      expect(copied).toEqual(['const a = 1;\nconst b = 2;\n']);
    });
  });

  it('拷的是源码本身，不带语言标签那一行', async () => {
    const view = await renderCode(SNIPPET);

    await userEvent.click(
      view.container.querySelector('[data-streamdown="code-block-copy-button"]') as Element,
    );

    await waitFor(() => {
      expect(copied[0]).not.toContain('ts\n');
    });
  });

  it('两个代码块各拷各的', async () => {
    const view = await renderCode('```ts\nfirst();\n```\n\n```ts\nsecond();\n```');

    const buttons = view.container.querySelectorAll('[data-streamdown="code-block-copy-button"]');
    expect(buttons).toHaveLength(2);
    await userEvent.click(buttons[1] as Element);

    await waitFor(() => {
      expect(copied).toEqual(['second();\n']);
    });
  });

  /**
   * 行内代码不该长出按钮：那是一句话里的一个词，不是一段可以拷走的东西。
   *
   * **同一段文字里既有围栏又有行内**，然后数按钮个数。
   *
   * 说明白一点：这条断言**测不出 `data-block` 那道判据**——把它改成恒假，本用例照样绿。
   * 原因是行内代码在 `MarkdownBody` 里被 `inlineCode` 那条映射先接走了，根本到不了
   * `CodeBlockCode`（实测产物是光秃秃的 `<code>`）。所以它守的是**当前这条渲染路径的
   * 结果**：行内不该有按钮、围栏该有一个。那道判据为什么仍然留着，写在实现那一侧。
   */
  it('行内代码没有复制按钮，围栏才有', async () => {
    const view = await renderCode('用 `const` 声明\n\n```ts\nconst a = 1;\n```');

    expect(
      view.container.querySelectorAll('[data-streamdown="code-block-copy-button"]'),
    ).toHaveLength(1);
  });

  /**
   * **只开复制这一颗，别的控件不许顺手带出来。**
   *
   * 这条是变异检验补出来的：把 `controls` 从"只开 code.copy"改成 `true`，其余用例
   * 一条都没红——而 `true` 会把下载 / 表格 / 全屏那几档一起打开，它们按 Tailwind 排版
   * （本仓没有 Tailwind），开出来是一排没有边框没有间距的裸按钮。那正是这个属性
   * 当初被整个关掉的原因。
   */
  it('代码块上只有复制那一颗按钮', async () => {
    const view = await renderCode(SNIPPET);

    const buttons = [...view.container.querySelectorAll('button')].map((one) =>
      one.getAttribute('data-streamdown'),
    );
    expect(buttons).toEqual(['code-block-copy-button']);
  });

  it('表格不长出那排控件', async () => {
    const view = render(<MarkdownBody text={'| a | b |\n| - | - |\n| 1 | 2 |'} live={false} />);

    await waitFor(() => {
      expect(view.container.querySelector('table')).not.toBeNull();
    });
    expect(view.container.querySelectorAll('button')).toHaveLength(0);
  });
});

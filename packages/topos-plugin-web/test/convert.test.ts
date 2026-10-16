import { describe, expect, it } from 'vitest';

import {
  CONVERT_TIMEOUT_HTML,
  htmlDepth,
  htmlToMarkdown,
  MAX_HTML_DEPTH,
  UNCONVERTIBLE_HTML,
} from '@/convert';
import { convertHtml, domDepth } from '@/convert-core';

describe('深度检查', () => {
  it('超过 512 层不转换，交回固定的一句', async () => {
    const deep = `${'<div>'.repeat(MAX_HTML_DEPTH + 1)}正文${'</div>'.repeat(MAX_HTML_DEPTH + 1)}`;
    const ok = `${'<div>'.repeat(MAX_HTML_DEPTH - 2)}正文${'</div>'.repeat(MAX_HTML_DEPTH - 2)}`;

    expect(htmlDepth(deep)).toBe(MAX_HTML_DEPTH + 1);
    expect(await htmlToMarkdown(deep)).toBe(UNCONVERTIBLE_HTML);
    expect(await htmlToMarkdown(ok)).toBe('正文');
  });

  /*
   * 两种绕过写法：非空元素写成 `<div/>`（HTML 里照样是打开），以及先写一堆多余的闭合标签
   * 想把计数压下去。两者在解析器眼里都是几万层嵌套。
   */
  it('`<div/>` 照样算打开；多余的闭合标签不减深度', async () => {
    const selfClosing = '<div/>'.repeat(20_000);
    // 每开一层就跟一个从没打开过的闭合标签：只认同名闭合的话它不减深度。
    const extraClosers = '<div></span>'.repeat(20_000);

    expect(htmlDepth(selfClosing)).toBeGreaterThan(MAX_HTML_DEPTH);
    expect(htmlDepth(extraClosers)).toBeGreaterThan(MAX_HTML_DEPTH);
    expect(await htmlToMarkdown(selfClosing)).toBe(UNCONVERTIBLE_HTML);
    expect(await htmlToMarkdown(extraClosers)).toBe(UNCONVERTIBLE_HTML);
  });

  it('解析后的 DOM 深度按迭代量，扫描漏掉的写法在这一道拦下', () => {
    // 闭合可省略的标签不计入扫描；但嵌在 <div> 里的 <ul><li> 链在 DOM 里是实打实的嵌套。
    const nested = '<ul><li>'.repeat(MAX_HTML_DEPTH);

    expect(htmlDepth(nested)).toBe(MAX_HTML_DEPTH);
    expect(convertHtml(nested)).toBe(UNCONVERTIBLE_HTML);
  });

  it('迭代深度量到上限即停，深树不递归', () => {
    type Node = { nodeType: number; firstChild: Node | null; nextSibling: Node | null };
    let root: Node = { nodeType: 1, firstChild: null, nextSibling: null };
    for (let at = 0; at < 100_000; at += 1) {
      root = { nodeType: 1, firstChild: root, nextSibling: null };
    }

    expect(domDepth(root)).toBe(MAX_HTML_DEPTH + 1);
  });

  it('省略闭合标签的列表项与空元素不累加扫描深度', () => {
    const items = Array.from(
      { length: 2000 },
      (_, at) => `<li>第 ${String(at)} 项<br><img src="a.png">`,
    );

    expect(htmlDepth(`<ul>${items.join('')}</ul>`)).toBe(1);
  });
});

describe('不阻塞事件循环', () => {
  it('转换在 worker 里跑：调用期间事件循环照常转', async () => {
    const order: string[] = [];
    const rows = Array.from({ length: 3000 }, (_, at) => `<tr><td>${String(at)}</td></tr>`);
    const pending = htmlToMarkdown(`<table>${rows.join('')}</table>`).then(() =>
      order.push('done'),
    );
    setImmediate(() => order.push('tick'));

    await pending;

    expect(order).toEqual(['tick', 'done']);
  });

  it('超过硬超时就终止线程，交回固定的一句', async () => {
    expect(await htmlToMarkdown('<p>正文</p>', { timeoutMs: 1 })).toBe(CONVERT_TIMEOUT_HTML);
  });
});

describe('删掉的东西', () => {
  it('几类标签与标记层面声明的隐藏都删掉，可见内容保留', async () => {
    const html = [
      '<p>可见段落</p>',
      '<script>window.secret = 1</script>',
      '<style>p { color: red }</style>',
      '<noscript>无脚本提示</noscript>',
      '<template><p>模板</p></template>',
      '<iframe src="x"></iframe>',
      '<p hidden>隐藏属性</p>',
      '<p aria-hidden="true">读屏隐藏</p>',
      '<input type="hidden" value="隐藏输入">',
      '<div style="display: none">样式隐藏</div>',
      '<span style="visibility:hidden">不可见</span>',
      '<span style="visibility: collapse">折叠</span>',
      '<a href="https://docs.test/" style="DISPLAY:NONE">隐藏链接</a>',
    ].join('');

    expect(await htmlToMarkdown(html)).toBe('可见段落');
  });

  it('表格转成 GFM 表格，标题与链接按 Markdown 写', async () => {
    const markdown = await htmlToMarkdown(
      '<h2>标题</h2><table><tr><th>名</th><th>值</th></tr><tr><td>甲</td><td>1</td></tr></table>' +
        '<p><a href="https://docs.test/a">链接</a></p>',
    );

    // 单元格补空格对齐是排版，不是结构：比较前把连续空格并成一个。
    expect(markdown.split('\n').map((line) => line.replace(/ +/gu, ' '))).toEqual([
      '## 标题',
      '',
      '| 名 | 值 |',
      '| --- | --- |',
      '| 甲 | 1 |',
      '',
      '[链接](https://docs.test/a)',
    ]);
  });
});

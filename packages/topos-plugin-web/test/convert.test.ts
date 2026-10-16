import { describe, expect, it } from 'vitest';

import { htmlDepth, htmlToMarkdown, MAX_HTML_DEPTH, UNCONVERTIBLE_HTML } from '@/convert';

describe('深度检查', () => {
  it('超过 512 层不转换，交回固定的一句', () => {
    const deep = `${'<div>'.repeat(MAX_HTML_DEPTH + 1)}正文${'</div>'.repeat(MAX_HTML_DEPTH + 1)}`;
    const ok = `${'<div>'.repeat(MAX_HTML_DEPTH)}正文${'</div>'.repeat(MAX_HTML_DEPTH)}`;

    expect(htmlDepth(deep)).toBe(MAX_HTML_DEPTH + 1);
    expect(htmlToMarkdown(deep)).toBe(UNCONVERTIBLE_HTML);
    expect(htmlToMarkdown(ok)).toBe('正文');
  });

  it('省略闭合标签的列表项、空元素与自闭合标签不累加深度', () => {
    const items = Array.from(
      { length: 2000 },
      (_, at) => `<li>第 ${String(at)} 项<br><img src="a.png">`,
    );

    expect(htmlDepth(`<ul>${items.join('')}</ul><x-a/>`)).toBe(1);
  });
});

describe('看不见的东西不进正文', () => {
  it('脚本、样式、内嵌框架与各种隐藏写法都删掉，可见内容保留', () => {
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

    const markdown = htmlToMarkdown(html);

    expect(markdown).toBe('可见段落');
  });

  it('表格转成 GFM 表格，标题与链接按 Markdown 写', () => {
    const markdown = htmlToMarkdown(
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

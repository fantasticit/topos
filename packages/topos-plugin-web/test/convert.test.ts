import { createHash } from 'node:crypto';
import { Worker } from 'node:worker_threads';

import domino from '@mixmark-io/domino';
import { gfm } from '@joplin/turndown-plugin-gfm';
import TurndownService from 'turndown';

import { describe, expect, it } from 'vitest';

import {
  CONVERT_TIMEOUT_HTML,
  htmlDepth,
  htmlToMarkdown,
  MAX_CONCURRENT_CONVERSIONS,
  MAX_CONVERT_CHARS,
  MAX_HTML_DEPTH,
  UNCONVERTIBLE_HTML,
  type WorkerFactory,
} from '@/convert';
import { convertHtml, domDepth } from '@/convert-core';

/** 只看正文。 */
async function md(html: string, options?: Parameters<typeof htmlToMarkdown>[1]): Promise<string> {
  return (await htmlToMarkdown(html, options)).text;
}

describe('深度检查', () => {
  it('超过 512 层不转换，交回固定的一句', async () => {
    const deep = `${'<div>'.repeat(MAX_HTML_DEPTH + 1)}正文${'</div>'.repeat(MAX_HTML_DEPTH + 1)}`;
    const ok = `${'<div>'.repeat(MAX_HTML_DEPTH - 2)}正文${'</div>'.repeat(MAX_HTML_DEPTH - 2)}`;

    expect(htmlDepth(deep)).toBe(MAX_HTML_DEPTH + 1);
    expect(await md(deep)).toBe(UNCONVERTIBLE_HTML);
    expect(await md(ok)).toBe('正文');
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
    expect(await md(selfClosing)).toBe(UNCONVERTIBLE_HTML);
    expect(await md(extraClosers)).toBe(UNCONVERTIBLE_HTML);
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
    const pending = md(`<table>${rows.join('')}</table>`).then(() => order.push('done'));
    setImmediate(() => order.push('tick'));

    await pending;

    expect(order).toEqual(['tick', 'done']);
  });

  it('超过硬超时就终止线程，交回固定的一句', async () => {
    expect(await md('<p>正文</p>', { timeoutMs: 1 })).toBe(CONVERT_TIMEOUT_HTML);
  });
});

describe('资源', () => {
  it('并发 N 个转换，同时只起 2 个线程，全部照样转完', async () => {
    let active = 0;
    let peak = 0;
    let started = 0;
    const spawn: WorkerFactory = (source, options) => {
      started += 1;
      active += 1;
      peak = Math.max(peak, active);
      const worker = new Worker(source, options);
      worker.once('exit', () => {
        active -= 1;
      });
      return worker;
    };

    const results = await Promise.all(
      Array.from({ length: 6 }, (_, at) => md(`<p>第 ${String(at)} 页</p>`, { spawn })),
    );

    expect(results).toEqual(Array.from({ length: 6 }, (_, at) => `第 ${String(at)} 页`));
    expect(started).toBe(6);
    expect(peak).toBe(MAX_CONCURRENT_CONVERSIONS);
  });

  it('超大页先截到上限再转：拿到截断后的正文并标 truncated，而不是超时', async () => {
    const section =
      '<div><h2>段落</h2><p>一些正文 <a href="/x">链接</a> 更多文字。</p><ul><li>甲</li><li>乙</li></ul></div>';
    const huge = section.repeat(Math.ceil((MAX_CONVERT_CHARS * 2) / section.length));

    const converted = await htmlToMarkdown(huge);

    expect(converted.truncated).toBe(true);
    expect(converted.text.startsWith('## 段落')).toBe(true);
    expect(converted.text).not.toBe(CONVERT_TIMEOUT_HTML);
  });

  it('取消即终止线程，以取消原因拒绝；之后照常可用', async () => {
    const controller = new AbortController();
    const reason = new Error('取消');
    let exited = false;
    const spawn: WorkerFactory = (source, options) => {
      const worker = new Worker(source, options);
      worker.once('exit', () => {
        exited = true;
      });
      queueMicrotask(() => controller.abort(reason));
      return worker;
    };

    await expect(htmlToMarkdown('<p>正文</p>', { signal: controller.signal, spawn })).rejects.toBe(
      reason,
    );
    await expect.poll(() => exited).toBe(true);
    expect(await md('<p>又能用了</p>')).toBe('又能用了');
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

    expect(await md(html)).toBe('可见段落');
  });

  it('表格转成 GFM 表格，标题与链接按 Markdown 写', async () => {
    const markdown = await md(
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

describe('大量平级段落', () => {
  it('批处理与原转换对含转义字符的段落逐字节一致', () => {
    const html = `\n${['<p>a &amp; b</p>', '<p>*强调*</p>', '<p>甲 &lt; 乙</p>'].join('\n').repeat(256)}\n`;
    const service = new TurndownService({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
      bulletListMarker: '-',
    });
    service.use(gfm);
    const original = service
      .turndown(domino.createDocument(html).body as unknown as TurndownService.Node)
      .trim();

    expect(convertHtml(html)).toBe(original);
  });
  it('段间不换行空格必须保留原转换结果', () => {
    const html = `<p>x</p>&nbsp;${'<p>x</p>'.repeat(512)}`;
    const service = new TurndownService();
    const original = service
      .turndown(domino.createDocument(html).body as unknown as TurndownService.Node)
      .trim();
    expect(convertHtml(html)).toBe(original);
  });

  it('段间带换行的 1 MB 平级段落也在硬超时前完成', () => {
    const count = 116_508;
    const html = '<p>x</p>\n'.repeat(count);
    const started = performance.now();
    const result = convertHtml(html);
    expect(result.length).toBe(count * 3 - 2);
    expect(performance.now() - started).toBeLessThan(4_000);
  }, 15_000);

  it('正式 worker 路径转换 1 MB 平级段落不触发硬超时', async () => {
    const result = await md('<p>x</p>'.repeat(131_072));
    expect(result).not.toBe(CONVERT_TIMEOUT_HTML);
    expect(result.length).toBe(393_214);
  }, 15_000);

  it('1 MB 平级段落能在硬超时之前转换且正文完整', async () => {
    const count = 131_072;
    const html = '<p>x</p>'.repeat(count);
    const started = performance.now();
    const result = convertHtml(html);

    const expected = Array.from({ length: count }, () => 'x').join('\n\n');
    expect(createHash('sha256').update(result).digest('hex')).toBe(
      createHash('sha256').update(expected).digest('hex'),
    );
    expect(performance.now() - started).toBeLessThan(4_000);
  }, 15_000);
});

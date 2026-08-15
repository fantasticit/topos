/**
 * Markdown 行解析（助手正文呈现）。
 *
 * 不断言颜色；只守：标记被吃掉、正文还在、半截标记不吞后面整段。
 */
import { describe, expect, it } from 'vitest';

import { markdownPlainText, parseMarkdownLine } from '@/render/markdown.js';

describe('行内标记', () => {
  it('粗体与行内代码的标记被去掉，正文保留', () => {
    expect(markdownPlainText('**文件读写** 与 `out/` 目录')).toBe('文件读写 与 out/ 目录');
    expect(parseMarkdownLine('**文件读写**')).toEqual([{ kind: 'bold', text: '文件读写' }]);
    expect(parseMarkdownLine('路径 `out/` 结束')).toEqual([
      { kind: 'plain', text: '路径 ' },
      { kind: 'code', text: 'out/' },
      { kind: 'plain', text: ' 结束' },
    ]);
  });

  it('标题行去掉 #，整行按粗体', () => {
    expect(parseMarkdownLine('## 行为准则')).toEqual([{ kind: 'bold', text: '行为准则' }]);
  });

  it('未闭合的 ** 或 ` 原样保留，不吞掉后面的字', () => {
    expect(markdownPlainText('**半截粗体')).toBe('**半截粗体');
    expect(markdownPlainText('代码 `半截')).toBe('代码 `半截');
  });
});

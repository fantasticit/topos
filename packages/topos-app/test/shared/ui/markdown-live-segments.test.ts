import { describe, expect, it } from 'vitest';

import { LIVE_SEGMENT_CHARS, liveSegmentsOf } from '@/shared/ui/markdown-live-segments.js';

function paragraphs(count: number, from = 0): string {
  return Array.from(
    { length: count },
    (_, index) => `第 ${String(from + index)} 段，说点不一样的话。`,
  )
    .join('\n\n')
    .concat('\n\n');
}

describe('shared/ui/markdown-live-segments 流式正文的分段', () => {
  it('短正文不分段', () => {
    expect(liveSegmentsOf('第一段\n\n第二段')).toEqual(['第一段\n\n第二段']);
  });

  it('各段拼回去就是原文，一个字符都不多不少', () => {
    const text = paragraphs(800);
    const segments = liveSegmentsOf(text);
    expect(segments.length).toBeGreaterThan(2);
    expect(segments.join('')).toBe(text);
  });

  it('尾段的长度有界，与正文总长无关', () => {
    for (const count of [400, 4_000]) {
      const segments = liveSegmentsOf(paragraphs(count));
      expect((segments.at(-1) ?? '').length).toBeLessThanOrEqual(LIVE_SEGMENT_CHARS * 2);
    }
  });

  it('边界稳定：正文变长之后，已经切好的段一个不变', () => {
    const text = paragraphs(1_000);
    let previous = liveSegmentsOf('');
    for (let end = 0; end <= text.length; end += 37) {
      const current = liveSegmentsOf(text.slice(0, end));
      expect(current.slice(0, previous.length - 1)).toEqual(previous.slice(0, -1));
      previous = current;
    }
  });

  it('边界稳定：下一行写到一半时不抢先下结论（列表项的编号正在到达）', () => {
    const item = (i: number): string =>
      `${'说明文字。'.repeat(45)}\n\n${String(i)}. **第 ${String(i)} 条**\n\n`;
    const text = Array.from({ length: 30 }, (_, i) => item(i + 1)).join('');
    let previous = liveSegmentsOf('');
    for (let end = 0; end <= text.length; end += 1) {
      const current = liveSegmentsOf(text.slice(0, end));
      expect(current.slice(0, previous.length - 1)).toEqual(previous.slice(0, -1));
      previous = current;
    }
  });

  it('不在围栏代码块里切：代码里的空行不是段落边界', () => {
    const code = `\`\`\`ts\n${Array.from({ length: 400 }, (_, i) => `const v${String(i)} = ${String(i)};\n`).join('\n')}\`\`\`\n\n`;
    const text = `${paragraphs(10)}${code}收尾一段。`;
    for (const segment of liveSegmentsOf(text)) {
      const fences = segment.match(/^```/gm) ?? [];
      expect(fences.length % 2).toBe(0);
    }
  });

  it('不切在缩进行前面：那是上一项的续行，切开会变成代码块', () => {
    const item = `- ${'这一项写得很长。'.repeat(30)}\n\n    续行。\n\n`;
    // 错开几种对齐：边界落在哪一个空行上取决于前面攒了多少字符。
    for (let pad = 0; pad < 240; pad += 17) {
      const text = `${'铺'.repeat(pad)}\n\n${item.repeat(40)}`;
      for (const segment of liveSegmentsOf(text).slice(1)) {
        expect(segment.startsWith(' ')).toBe(false);
      }
    }
  });

  it('不切在列表项与定义前面：松散列表、脚注与引用式链接切开会渲染成两样', () => {
    const loose = (i: number): string =>
      `${String(i)}. **第 ${String(i)} 条**\n\n   ${'说明文字。'.repeat(30)}\n\n`;
    const bullets = `- ${'要点。'.repeat(60)}\n\n`;
    const defs = `[^${'n'}]: ${'脚注正文。'.repeat(40)}\n\n[r]: http://127.0.0.1:8080/${'x'.repeat(200)}\n\n`;
    for (let pad = 0; pad < 240; pad += 17) {
      const text = `${'铺'.repeat(pad)}\n\n${Array.from({ length: 40 }, (_, i) => loose(i + 1)).join('')}${bullets.repeat(20)}${defs.repeat(20)}收尾。`;
      for (const segment of liveSegmentsOf(text).slice(1)) {
        expect(segment).not.toMatch(/^(?:[*+-]|\d{1,9}[.)])(?:\s|$)/);
        expect(segment).not.toMatch(/^\[[^\]]+\]:/);
      }
    }
  });

  it('只切在空行上：表格与多行段落内部的换行不是边界', () => {
    const row = '| 列一 | 列二 | 列三 |\n';
    const table = `| 表头 | 表头 | 表头 |\n| --- | --- | --- |\n${row.repeat(120)}\n`;
    for (const segment of liveSegmentsOf(table.repeat(6))) {
      expect(segment.startsWith('| 表头')).toBe(true);
    }
  });
});

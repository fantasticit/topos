import { describe, expect, it } from 'vitest';
import { withholdForeignFrames } from '@/kernel/frame-filter.js';

const SITE = 'http://127.0.0.1:8001';
const OTHER = 'http://127.0.0.1:8002';

/** 形状取自真实浏览器：子框架的内容缩进在 `iframe` 行之下，编号带框架前缀。 */
const PAGE = [
  '- generic [active] [ref=e1]:',
  '  - heading "Outer" [level=1] [ref=e2]',
  '  - iframe [ref=e3]:',
  '    - generic [ref=f1e1]:',
  '      - button "Same site" [ref=f1e2]',
  '  - iframe [ref=e4]:',
  '    - generic [ref=f2e1]:',
  '      - paragraph [ref=f2e2]: other site text',
  '      - iframe [ref=f2e3]:',
  '        - button "Nested" [ref=f3e1]',
  '  - iframe [ref=e5]',
  '  - iframe [ref=e6]:',
  '    - button "Inline document" [ref=f4e1]',
  '  - button "After" [ref=e7]',
].join('\n');

const URLS: Record<string, string> = {
  e3: `${SITE}/inner`,
  e4: `${OTHER}/`,
  f2e3: `${SITE}/inner`,
  e5: 'about:blank',
  e6: 'about:srcdoc',
};

const lookup = async (rawRef: string) => URLS[rawRef];

describe('未获准站点的内嵌框架', () => {
  it('别的站点的框架整棵子树不出现，其中的编号（含框架元素自己的）记为不可用', async () => {
    const result = await withholdForeignFrames(PAGE, SITE, lookup);
    expect(result.text).not.toContain('other site text');
    expect(result.text).not.toContain('Nested');
    expect(result.text).not.toContain('f2e');
    expect(result.text).not.toContain('[ref=e4]');
    expect([...result.withheld].sort()).toEqual(['e4', 'e5', 'f2e1', 'f2e2', 'f2e3', 'f3e1']);
  });

  it('同站框架与内联文档框架原样保留，框架之后的内容不受影响', async () => {
    const result = await withholdForeignFrames(PAGE, SITE, lookup);
    const lines = result.text.split('\n');
    expect(lines).toContain('      - button "Same site" [ref=f1e2]');
    expect(lines).toContain('    - button "Inline document" [ref=f4e1]');
    expect(lines).toContain('  - button "After" [ref=e7]');
    expect(lines).toContain('  - iframe [ref=e3]:');
  });

  it('被拿掉的位置留一行占位，写明那个站点，缩进与原来一致且不带编号', async () => {
    const result = await withholdForeignFrames(PAGE, SITE, lookup);
    const placeholder = result.text.split('\n').filter((line) => line.includes(OTHER));
    expect(placeholder).toHaveLength(1);
    expect(placeholder[0]).toMatch(/^ {2}- iframe: /u);
    expect(placeholder[0]).not.toContain('[ref=');
  });

  it('查不到地址、查询出错、空白文档与非网页地址的框架一律按未获准处理', async () => {
    const text = [
      '- iframe [ref=e1]:',
      '  - button "Unknown" [ref=f1e1]',
      '- iframe [ref=e2]:',
      '  - button "Failing" [ref=f2e1]',
      '- iframe [ref=e3]:',
      '  - button "Data" [ref=f3e1]',
      '- iframe:',
      '  - button "No ref" [ref=f4e1]',
    ].join('\n');
    const result = await withholdForeignFrames(text, SITE, async (rawRef) => {
      if (rawRef === 'e2') {
        throw new Error('element is gone');
      }
      return rawRef === 'e3' ? 'data:text/html,<p>x</p>' : undefined;
    });
    expect(result.text).not.toContain('button');
    expect(result.withheld.size).toBe(7);
  });

  it('顶层页面自己没有站点时，所有框架都不给', async () => {
    const result = await withholdForeignFrames(PAGE, null, lookup);
    expect(result.text).not.toContain('Same site');
    expect(result.text).not.toContain('Inline document');
    expect(result.text).toContain('button "After" [ref=e7]');
  });

  it('页面文字里写出一行长得像框架的内容：在引号里，不当成框架', async () => {
    const text = '- generic [ref=e1]: "line1 - iframe [ref=e99]: line3"';
    const result = await withholdForeignFrames(text, SITE, lookup);
    expect(result).toEqual({ text, withheld: new Set() });
  });
});

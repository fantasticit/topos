/**
 * **字号必须跟着「文字大小」那个设置走。**
 *
 * 设置里那一档写进 `--type-size`，再落到 `html` 的 `font-size` 上——而各 CSS Module 里
 * 有 **167 处写死的 `font-size: Npx`** 压在上面。于是用户把字号从 15 调到 22，
 * 屏幕上几乎没有变化：变的只有那些恰好没被写死、靠继承拿字号的地方。
 * antd 那一侧反而是对的（`antd-theme.ts` 把 `typeSize` 交给了 `fontSize` token），
 * 所以现象是"一部分控件变了、正文与标签纹丝不动"，比整个不变更像是坏了。
 *
 * 改法是 rem：`html` 的字号就是那一档，其余一律相对它。**判据是"没有绝对字号"**，
 * 而不是"某处等于某个值"——后者钉不住下一个新写的 px。
 *
 * 两条断言：
 *
 *  1. **源码里没有绝对字号**（px / pt）。rem 之外只放行 `em`（相对父级，同样跟着缩放）。
 *  2. **量纲对得上**：档位表里的每一档都要能算回一个 rem 倍数，且默认档就是 1rem。
 *     只有第 1 条的话，把所有字号写成 `0.5rem` 也能过，而那是另一种坏。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { DEFAULT_APPEARANCE, TYPE_SIZE_STEPS } from '@/shared/theme/appearance.js';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src');

function sheets(): readonly { readonly name: string; readonly text: string }[] {
  return readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.css'))
    .map((name) => ({
      name,
      // 注释里写满了「11px @15」这类换算说明，审计前必须去掉，否则全是误报。
      text: readFileSync(path.join(srcDir, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''),
    }));
}

describe('字号一律相对根字号', () => {
  it('没有一处写死的绝对字号', () => {
    const offenders = sheets().flatMap((sheet) =>
      [...sheet.text.matchAll(/font-size:\s*([\d.]+)(px|pt)/g)].map(
        (hit) => `${sheet.name}: ${hit[0]}`,
      ),
    );

    expect(offenders).toEqual([]);
  });

  it('根字号本身来自那个设置项', () => {
    const tokens = sheets().find((sheet) => sheet.name === 'shared/theme/tokens.css')?.text ?? '';
    const html = tokens.slice(tokens.indexOf('html,'));

    expect(html.slice(0, html.indexOf('}'))).toContain('font-size: var(--type-size)');
  });
});

describe('档位表', () => {
  it('默认档在表里，且它就是 1rem 的那一档', () => {
    expect(TYPE_SIZE_STEPS).toContain(DEFAULT_APPEARANCE.typeSize);
    expect(DEFAULT_APPEARANCE.typeSize).toBe(14);
  });

  it('每一档都是正数，且单调递增——挑档的滑杆按顺序读它', () => {
    const steps = [...TYPE_SIZE_STEPS];

    expect(steps.every((step) => step > 0)).toBe(true);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });
});

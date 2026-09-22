/**
 * 窗口外框那两份样式的**结构审计**。
 *
 * 「好不好看」要眼睛看，无头环境里做不到；这里只管两件静态约束：
 * 而且一旦破掉就会在某个平台上悄悄坏掉的事：
 *
 *  1. **自绘滑块只在 styled 模式；隐藏规则只针对非主对话区域。** macOS 主对话
 *     继续使用 WKWebView 原生 overlay 滚动条，其余区域不展示滑块。
 *
 *  2. **这份文件里一个色值字面量都不许有。** 滚动条颜色全部从 `--foreground` 派生，
 *     亮 / 暗两套才会自动都成立。抄一个 hex 进来，暗色下就会剩一条看不见的滑块——
 *     `--danger` 当初正是这么被抄成两份的。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

/** 注释里写满了色值与像素说明，审计前必须先去掉，否则全是误报。 */
function read(name: string): string {
  return readFileSync(path.join(srcDir, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
}

const chrome = read('shared/theme/native-chrome.css');
const packagesDir = path.resolve(srcDir, '../..');

function cssSources(dir: string): readonly string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return cssSources(file);
    }
    return entry.name.endsWith('.css') ? [file] : [];
  });
}

/** 每一条带 `::-webkit-scrollbar` 的选择器，按逗号拆开逐条看。 */
function scrollbarSelectors(css: string): readonly string[] {
  return [...css.matchAll(/([^{}]*::-webkit-scrollbar[^{}]*)\{/g)]
    .flatMap((match) => (match[1] ?? '').split(','))
    .map((one) => one.trim())
    .filter((one) => one !== '');
}

describe('主对话保留原平台滚动条，其余区域只隐藏滑块', () => {
  it('自绘规则被 styled 圈住，隐藏规则排除主对话', () => {
    const selectors = scrollbarSelectors(chrome);

    expect(selectors.length).toBeGreaterThan(0);
    expect(
      selectors.filter(
        (one) =>
          !one.includes("[data-scrollbar='styled']") &&
          !one.includes(':not([data-primary-scroll-region])'),
      ),
    ).toEqual([]);
  });

  it('滚动条样式只写在这一份文件里，别处不许再抄一套', () => {
    const strays = readdirSync(packagesDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .flatMap((entry) => {
        const src = path.join(packagesDir, entry.name, 'src');
        return existsSync(src) ? cssSources(src) : [];
      })
      .filter((file) => file !== path.join(srcDir, 'shared/theme/native-chrome.css'))
      .filter((file) =>
        /::-webkit-scrollbar|scrollbar-(?:width|color)\s*:/.test(
          readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''),
        ),
      )
      .map((file) => path.relative(packagesDir, file));

    expect(strays).toEqual([]);
  });
});

describe('颜色全部从主题通道派生', () => {
  it('没有 hex 色值，也没有直接写死通道的 hsl()', () => {
    const hex = chrome.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    const rawFunctions = chrome.match(/\b(?:hsl|rgb)a?\((?!var\()/g) ?? [];

    expect([...hex, ...rawFunctions]).toEqual([]);
  });
});

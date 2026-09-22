/**
 * 窗口外框那两份样式的**结构审计**。
 *
 * 「好不好看」要眼睛看，无头环境里做不到；这里只管两件静态约束：
 * 而且一旦破掉就会在某个平台上悄悄坏掉的事：
 *
 *  1. **自绘滚动条必须被 `data-scrollbar='styled'` 圈住。** 少了这层限定，
 *     macOS 的 WKWebView 会从 overlay 滚动条（不占布局、静止时收起）切回经典滚动条——
 *     那是把原生的那套顶掉，方向正好反了。属性没写上去时也必须不匹配：JS 还没跑完
 *     的那一帧应该停在系统那套，而不是先画上再说。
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

describe('自绘滚动条只在该自绘的那一侧生效', () => {
  it('每一条 ::-webkit-scrollbar 规则都被 data-scrollbar=styled 圈住', () => {
    const selectors = scrollbarSelectors(chrome);

    expect(selectors.length).toBeGreaterThan(0);
    expect(selectors.filter((one) => !one.includes("[data-scrollbar='styled']"))).toEqual([]);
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

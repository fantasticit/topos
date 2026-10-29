/**
 * **画第一帧之前跑的那段脚本。**
 *
 * ## 它为什么是 `public/` 下一份手写的 JS，而不是模块
 *
 * 要它在**首帧之前**生效，就只能是 `<head>` 里一条同步的经典脚本：模块脚本一律延后，
 * 浏览器完全可以先画一帧再去跑它——那正好是要消掉的那一帧。
 *
 * **不能写成内联脚本**：桌面壳的 CSP 里 `script-src` 只有 `'self'`（`tauri.conf.json`），
 * 内联脚本在打包后的应用里会被直接拦掉，而开发服上一切正常——一个只在正式包里
 * 复现的失效。
 *
 * ## 代价与看守
 *
 * 代价是存储键有了第二份（这里一份，`first-paint.ts` 一份）。手法与
 * `vite-plugin-host.ts` 那两条路径常量逐字相同：**跨边界的名字契约由用例守着**，
 * 而不是由一条会带来别的后果的 import 守着。下面第一条用例就是那份看守。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { FIRST_PAINT_KEY } from '@/app/bootstrap/first-paint.js';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const bootPath = path.join(packageRoot, 'public/first-paint.js');
const indexPath = path.join(packageRoot, 'index.html');

function runBoot(): void {
  vm.runInThisContext(readFileSync(bootPath, 'utf8'), { filename: 'first-paint.js' });
}

beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.scheme;
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.themeSource;
});

afterEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.scheme;
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.themeSource;
});

it('引导脚本读的键与界面写的是同一个', () => {
  // 引号形态由 Prettier 定死（单引号），所以这条比对是确定的。
  expect(readFileSync(bootPath, 'utf8')).toContain(`'${FIRST_PAINT_KEY}'`);
});

it('首页在 head 里同步加载它，且排在样式之前', () => {
  const html = readFileSync(indexPath, 'utf8');
  const tag = '<script src="/first-paint.js"></script>';
  expect(html).toContain(tag);
  // 同步：既不带 defer 也不带 type=module，否则它会被推到首帧之后。
  expect(html).not.toContain('first-paint.js" defer');
  expect(html.indexOf(tag)).toBeLessThan(html.indexOf('</head>'));
});

it('量具那一页的 head 与首页逐字相同——否则量的就不是真页面', () => {
  const headOf = (html: string): string =>
    html.slice(html.indexOf('<head>'), html.indexOf('</head>'));
  expect(
    headOf(readFileSync(path.join(packageRoot, 'test/first-paint-preview.html'), 'utf8')),
  ).toBe(headOf(readFileSync(indexPath, 'utf8')));
});

it('上一次是暗色，第一帧就是暗色', () => {
  localStorage.setItem(FIRST_PAINT_KEY, JSON.stringify({ scheme: 'dark', surfaces: [] }));
  runBoot();
  expect(document.documentElement.dataset.scheme).toBe('dark');
});

it('上一次是亮色，第一帧就是亮色', () => {
  localStorage.setItem(FIRST_PAINT_KEY, JSON.stringify({ scheme: 'light', surfaces: [] }));
  runBoot();
  expect(document.documentElement.dataset.scheme).toBe('light');
});

it('跟随系统的首帧记录偏好来源并使用系统当前配色', () => {
  localStorage.setItem(
    FIRST_PAINT_KEY,
    JSON.stringify({ scheme: 'light', schemePreference: 'system', surfaces: [] }),
  );
  runBoot();
  expect(document.documentElement.dataset.themeSource).toBe('system');
  expect(document.documentElement.dataset.theme).toBe('light');
});

it('没记过即跟随系统，首帧仍有确定的主题属性', () => {
  runBoot();
  expect(document.documentElement.dataset.scheme).toBe('light');
  expect(document.documentElement.dataset.themeSource).toBe('system');
});

it('内容损坏时不抛，也不写', () => {
  localStorage.setItem(FIRST_PAINT_KEY, '{这不是 JSON');
  expect(() => {
    runBoot();
  }).not.toThrow();
  expect(document.documentElement.dataset.scheme).toBe('light');
});

it('配色档不认识时不写——半份提示会把界面涂成一个谁都没选过的样子', () => {
  localStorage.setItem(FIRST_PAINT_KEY, JSON.stringify({ scheme: 'sepia' }));
  runBoot();
  expect(document.documentElement.dataset.scheme).toBe('light');
});

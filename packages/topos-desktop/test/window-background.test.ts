/**
 * **窗口底色必须等于界面亮色档的底色。**
 *
 * 启动时的白有三层，这是最外面那一层：Tauri 把窗口和 WebView 都建起来了，而页面还
 * 一个像素都没画——那一刻露出来的是这一格。不设它，两个平台给的都是白
 * （`background_color` 缺省为 `None`，见 tauri-utils 的 `WindowConfig`），于是哪怕
 * 页面第一帧画得再准，前面也先闪一下画布白。
 *
 * **它只能是一个定值**：窗口比 WebView 先存在，那一刻没有任何办法知道这台机器上的
 * 用户选的是哪一档。取亮色档——出厂缺省就是亮色，新机器因此严丝合缝；暗色档的用户
 * 仍会在这一层看到极短的一帧浅色，这笔欠账记在
 * `openspec/changes/topos-first-paint/tasks.md` 里，要清它得让壳自己把上一次的档位
 * 存在 WebView 之外的地方。
 *
 * 这条用例看住的是**两处不许漂移**：改了 `tokens.css` 的 `--background` 而忘了改
 * `tauri.conf.json`，现象就是启动时窗口与首帧差半档——没人会为半档灰去查配置。
 *
 * Windows 那份平台覆盖（`tauri.windows.conf.json`）是**整数组替换**，这一格也得带过去；
 * 看住它的是 `window-chrome.test.ts` 的「完整复写窗口」那条——它按逐字段相等比对两份
 * 配置，漏掉任何一格都会红（本轮就是它先红的）。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const conf = JSON.parse(readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')) as {
  app?: { windows?: readonly { backgroundColor?: string }[] };
};

/**
 * 把 `tokens.css` 那种「H S% L%」通道串算成 `#RRGGBB`。
 *
 * 照 CSS Color 4 的 HSL→RGB 逐字实现，没有近似：这一份要与浏览器算出来的同一个数
 * 对上，差一就白写了（实测 Chrome 对 `240 6% 95%` 给的是 `rgb(241, 241, 243)`）。
 */
function hexOf(channels: string): string {
  const [hue, saturation, lightness] = channels
    .split(/\s+/)
    .map((part) => Number.parseFloat(part)) as [number, number, number];
  const s = saturation / 100;
  const l = lightness / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  const sector = Math.floor(hue / 60) % 6;
  const table: readonly (readonly [number, number, number])[] = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ];
  const rgb = table[sector] ?? [0, 0, 0];
  return `#${rgb
    .map((part) =>
      Math.round((part + m) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
    .toUpperCase()}`;
}

/** `:root` 那一段里的 `--background`。取第一次出现的那条，暗色档的覆盖排在后面。 */
function lightBackground(): string {
  const tokens = readFileSync(
    path.join(root, '../topos-app/src/shared/theme/tokens.css'),
    'utf8',
  ).replace(/\/\*[\s\S]*?\*\//g, '');
  const found = /--background:\s*([^;]+);/.exec(tokens);
  if (found?.[1] === undefined) {
    throw new Error('tokens.css 里找不到 --background');
  }
  return found[1].trim();
}

it('窗口底色与界面亮色档的底色是同一个值', () => {
  expect(conf.app?.windows?.[0]?.backgroundColor).toBe(hexOf(lightBackground()));
});

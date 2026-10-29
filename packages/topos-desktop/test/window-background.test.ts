/**
 * **窗口底色必须等于界面亮色档的底色。**
 *
 * 启动时的白有三层，这是最外面那一层：Tauri 把窗口和 WebView 都建起来了，而页面还
 * 一个像素都没画——那一刻露出来的是这一格。不设它，两个平台给的都是白
 * （`background_color` 缺省为 `None`，见 tauri-utils 的 `WindowConfig`），于是哪怕
 * 页面第一帧画得再准，前面也先闪一下画布白。macOS 平台覆盖另有透明材质窗口。
 *
 * **它只能是一个定值**：窗口比 WebView 先存在，那一刻没有任何办法知道这台机器上的
 * 用户选的是哪一档。Windows 的实色窗口（Windows 10，及 Windows 11 建透明窗口之前的配置值）取亮色档；系统为暗色时可能先见浅色窗口底，
 * 这笔欠账记在
 * `openspec/changes/topos-first-paint/tasks.md` 里，要清它得让壳自己把上一次的档位
 * 存在 WebView 之外的地方。
 *
 * 这条用例看住的是**两处不许漂移**：改了生成色板的 `--background` 而忘了改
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

/** 生成色板里 `:root` 那一段的 `--background`。 */
function lightBackground(): string {
  const tokens = readFileSync(
    path.join(root, '../topos-app/src/shared/theme/palette.generated.css'),
    'utf8',
  ).replace(/\/\*[\s\S]*?\*\//g, '');
  const found = /--background:\s*([^;]+);/.exec(tokens);
  if (found?.[1] === undefined) {
    throw new Error('palette.generated.css 里找不到 --background');
  }
  return found[1].trim();
}

it('窗口底色与界面亮色档的底色是同一个值', () => {
  expect(conf.app?.windows?.[0]?.backgroundColor).toBe(hexOf(lightBackground()));
});

/*
 * **有意改过（topos-windows-mica-sidebar，用户 2026-10-29 裁决）。** 原题是「macOS 材质窗口单独
 * 启用透明背景，其他平台保留实色基线」；现在 Windows 11 也接材质，但**配置里的 Windows 窗口
 * 仍是不透明实色**——透明只在壳判定为 Mica 时于建窗那一刻打开，Windows 10 与 Linux 拿到的
 * 都是实色窗口。这条守的是「透明不写死进配置」：写死的话 Windows 10 会得到一个没有背景材质
 * 的透明窗口。按 build 判定、回退色不透明这几条由 `window_material.rs` 的 cargo 用例守。
 */
it('材质平台才建透明窗口：macOS 由配置打开，Windows 由壳按系统版本打开，配置保持实色', () => {
  const read = (name: string) =>
    JSON.parse(readFileSync(path.join(root, `src-tauri/${name}`), 'utf8')) as {
      app?: {
        windows?: readonly {
          create?: boolean;
          transparent?: boolean;
          backgroundColor?: string;
          windowEffects?: { effects?: readonly string[] };
        }[];
      };
    };
  const mac = read('tauri.macos.conf.json').app?.windows?.[0];
  const win = read('tauri.windows.conf.json').app?.windows?.[0];
  expect(conf.app?.windows?.[0]?.backgroundColor).toBeDefined();
  expect(mac?.transparent).toBe(true);
  expect(mac?.windowEffects).toBeUndefined();
  expect({
    transparent: win?.transparent,
    backgroundColor: win?.backgroundColor,
    create: win?.create,
    windowEffects: win?.windowEffects,
  }).toEqual({
    transparent: false,
    backgroundColor: conf.app?.windows?.[0]?.backgroundColor,
    create: false,
    windowEffects: undefined,
  });
  const rust = readFileSync(path.join(root, 'src-tauri/src/lib.rs'), 'utf8');
  const material = readFileSync(path.join(root, 'src-tauri/src/window_material.rs'), 'utf8');
  expect(rust).toContain('apply_vibrancy(');
  expect(rust).toContain('NativeMaterialStatus(available)');
  expect(rust).toContain('window_material::create_main_window(app)?');
  expect(material).toContain('.transparent(current_backdrop().needs_transparent_window())');
  expect(material).toContain('apply_mica(');
});

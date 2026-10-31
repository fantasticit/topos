/**
 * **窗口底色必须等于界面亮色档的底色。**
 *
 * 启动时的白有三层，这是最外面那一层：Tauri 把窗口和 WebView 都建起来了，而页面还
 * 一个像素都没画——那一刻露出来的是这一格。不设它，两个平台给的都是白
 * （`background_color` 缺省为 `None`，见 tauri-utils 的 `WindowConfig`），于是哪怕
 * 页面第一帧画得再准，前面也先闪一下画布白。macOS 平台覆盖另有透明材质窗口。
 *
 * **配置里这一格只能是一个定值**：配置里的窗口比 WebView 先存在，也比壳的 `setup` 先存在。
 * Linux 仍用它（亮色档）；暗色档用户在 Linux 上可能先见一帧浅色窗口底，欠账记在
 * `openspec/changes/topos-first-paint/tasks.md`。Windows 不再用它建窗：壳在 `setup` 第一步读
 * 宿主盘上的外观偏好（`<数据根>/desktop/config.json`，在 WebView 之外）再建窗，取色规则与用例在
 * `src-tauri/src/window_background.rs`（topos-windows-solid-sidebar 裁决 2）；这里的定值只剩
 * 「Windows 配置与主配置同值」那一层意义。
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

/** 生成色板里某一段（`:root` 或暗色档）的 `--background`。 */
function paletteBackground(selector: string): string {
  const tokens = readFileSync(
    path.join(root, '../topos-app/src/shared/theme/palette.generated.css'),
    'utf8',
  ).replace(/\/\*[\s\S]*?\*\//g, '');
  const block = tokens.split('}').find((one) => one.split('{')[0]?.trim() === selector) ?? '';
  const found = /--background:\s*([^;]+);/.exec(block);
  if (found?.[1] === undefined) {
    throw new Error(`palette.generated.css 的 ${selector} 里找不到 --background`);
  }
  return found[1].trim();
}

function lightBackground(): string {
  return paletteBackground(':root');
}

/** 壳里建窗底色模块的一个字符串常量。 */
function rustConstant(name: string): string | undefined {
  const source = readFileSync(path.join(root, 'src-tauri/src/window_background.rs'), 'utf8');
  return new RegExp(`const ${name}: &str = "([^"]*)";`).exec(source)?.[1];
}

it('窗口底色与界面亮色档的底色是同一个值', () => {
  expect(conf.app?.windows?.[0]?.backgroundColor).toBe(hexOf(lightBackground()));
});

/*
 * 侧栏原生材质只在 macOS 申请（topos-windows-solid-sidebar，用户 2026-10-30 裁决）。
 * Windows 窗口不透明且底色与主配置同值：只改壳判定而窗口仍透明，首帧前会露出桌面；
 * 壳是否申请材质由 `lib.rs` 的 `sidebar_material_for` 判定，那一格由 `cargo test` 守着。
 */
it('只有 macOS 材质窗口启用透明背景，Windows 与其他平台保留实色基线', () => {
  const mac = JSON.parse(
    readFileSync(path.join(root, 'src-tauri/tauri.macos.conf.json'), 'utf8'),
  ) as {
    app?: {
      windows?: readonly {
        transparent?: boolean;
        windowEffects?: { effects?: readonly string[] };
      }[];
    };
  };
  expect(conf.app?.windows?.[0]?.backgroundColor).toBeDefined();
  expect(mac.app?.windows?.[0]?.transparent).toBe(true);
  expect(mac.app?.windows?.[0]?.windowEffects).toBeUndefined();
  const windows = JSON.parse(
    readFileSync(path.join(root, 'src-tauri/tauri.windows.conf.json'), 'utf8'),
  ) as { app?: { windows?: readonly { transparent?: boolean; backgroundColor?: string }[] } };
  expect(windows.app?.windows?.[0]).toMatchObject({
    transparent: false,
    backgroundColor: conf.app?.windows?.[0]?.backgroundColor,
  });
  const rust = readFileSync(path.join(root, 'src-tauri/src/lib.rs'), 'utf8');
  expect(rust).toContain('apply_vibrancy(');
  expect(rust).toContain('sidebar_material_for(std::env::consts::OS)');
  expect(rust).toContain('NativeMaterialStatus(available)');
});

/*
 * Windows 暗色档启动白闪（topos-windows-solid-sidebar 裁决 2）：壳按外观偏好建窗，底色只有两个取值。
 * Rust 那两份字面量是生成色板的抄本，这里逐档对账——改了 `theme-palette.json` 而忘了改壳，
 * 现象是启动瞬间窗口与首帧差一档，没人会为此去查 Rust。
 */
it('壳的建窗底色与色板亮暗两档的 --background 逐档同值', () => {
  expect({
    light: rustConstant('WINDOW_BACKGROUND_LIGHT'),
    dark: rustConstant('WINDOW_BACKGROUND_DARK'),
  }).toEqual({
    light: hexOf(paletteBackground(':root')),
    dark: hexOf(paletteBackground(":root[data-scheme='dark']")),
  });
});

/*
 * 偏好的真相是宿主的 `<数据根>/desktop/config.json`（`@topos/host` 的 `desktop-config.ts`）。
 * 壳不能 import 它，只能抄目录名与文件名；抄错了就永远读不到偏好、安静地退回系统外观。
 */
it('壳读的外观偏好位置与宿主的桌面配置是同一个文件', () => {
  const host = readFileSync(path.join(root, '../topos-host/src/desktop-config.ts'), 'utf8');
  const hostConstant = (name: string): string | undefined =>
    new RegExp(`export const ${name} = '([^']*)';`).exec(host)?.[1];
  expect({
    dir: rustConstant('DESKTOP_CONFIG_DIRNAME'),
    file: rustConstant('DESKTOP_CONFIG_FILENAME'),
  }).toEqual({
    dir: hostConstant('DESKTOP_CONFIG_DIRNAME'),
    file: hostConstant('DESKTOP_CONFIG_FILENAME'),
  });
});

/*
 * 配置里建的窗口在 `setup` 之前就出现了，那时改底色已经晚了一帧；所以 Windows 主窗口
 * 不由配置自动建，而由壳在 `setup` 第一步按偏好算好底色再建（`create_main_window`）。
 *
 * 评审修订：建窗底色同样以 `sidebar_material_for` 为判据，经 `main_window_background` 取——判为原生材质时
 * 不覆盖配置底色（`background_color` 同时作用于 WebView 层，不透明色会盖住系统材质）。所以 `create_main_window`
 * 里唯一一处 `background_color` 只能吃那个判定的结果，不许直接吃偏好取色。判定本身由 `cargo test` 守着；
 * `create_main_window` 是 `cfg(windows)`，本机测不到，接线只能在这一层按调用形状看。
 */
it('Windows 主窗口不由配置自动建，由壳按材质判定与外观偏好算好底色再建', () => {
  const windows = JSON.parse(
    readFileSync(path.join(root, 'src-tauri/tauri.windows.conf.json'), 'utf8'),
  ) as { app?: { windows?: readonly { create?: boolean }[] } };
  const rust = readFileSync(path.join(root, 'src-tauri/src/lib.rs'), 'utf8');
  const start = rust.indexOf('fn create_main_window(');
  const body = start < 0 ? '' : rust.slice(start, rust.indexOf('\n}\n', start));
  expect({
    create: windows.app?.windows?.[0]?.create,
    wired: rust.includes('create_main_window(app)?;'),
    judged:
      /main_window_background\(\s*sidebar_material_for\(std::env::consts::OS\),\s*\|\|\s*\{?\s*window_background::background_for_data_root\(\s*data_root\(app\.handle\(\)\)\.as_deref\(\),\s*window_background::system_scheme\(\),?\s*\)/.test(
        body,
      ),
    backgroundCalls: body.match(/background_color\([^)]*\)/g),
  }).toEqual({
    create: false,
    wired: true,
    judged: true,
    backgroundCalls: ['background_color(color)'],
  });
});

/**
 * 窗口外框的两条硬约束。
 *
 *  1. **macOS 上标题栏交给内容**（`Overlay`）：红绿灯浮在界面上，顶部不再有一条
 *     系统灰带。`Overlay` 在 `tauri-runtime-wry` 里只做两件事——透明标题栏 +
 *     `fullSizeContentView`，**它不隐藏标题**。缺 `hiddenTitle` 的话，"Topos"
 *     四个字会直接压在界面顶部的内容上；这两条必须成对出现。
 *  2. **Windows 单独关系统标题栏。** 平台配置的 `app.windows` 是整数组替换，必须把
 *     通用窗口的完整形状一起带过去；否则只写 `decorations: false` 会顺手丢掉尺寸与标题。
 *     macOS 仍保留系统红绿灯，Linux 仍保留系统标题栏。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const conf = JSON.parse(readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')) as {
  app: {
    windows: readonly {
      readonly label?: string;
      readonly titleBarStyle?: string;
      readonly hiddenTitle?: boolean;
      readonly decorations?: boolean;
      readonly title?: string;
      readonly trafficLightPosition?: { readonly x: number; readonly y: number };
    }[];
  };
};
const capabilities = JSON.parse(
  readFileSync(path.join(root, 'src-tauri/capabilities/default.json'), 'utf8'),
) as { permissions: readonly string[] };
const windowsConf = JSON.parse(
  readFileSync(path.join(root, 'src-tauri/tauri.windows.conf.json'), 'utf8'),
) as typeof conf;

const windows = conf.app.windows;
const windowsPlatform = windowsConf.app.windows;

describe('沉浸式标题栏', () => {
  it('主窗口把 macOS 标题栏铺进内容，并且不再画标题文字', () => {
    expect(windows[0]).toMatchObject({
      titleBarStyle: 'Overlay',
      hiddenTitle: true,
      trafficLightPosition: { x: 9, y: 27 },
    });
  });

  it('只有一个主窗口，且保留系统边框', () => {
    expect(windows.map((one) => [one.label, one.decorations ?? true])).toEqual([['main', true]]);
  });

  /*
   * **有意改过（topos-windows-mica-sidebar，用户 2026-10-29 裁决 Win11 接 Mica）。**
   * 除了关系统标题栏，Windows 现在还多一格 `create: false`：透明与否必须在建窗时按系统
   * build 决定（Windows 11 透明 + Mica，Windows 10 不透明），所以主窗口改由壳的 setup 用
   * **这同一份配置**建。其余字段——包括 `transparent: false` 与实色底——仍须逐字段相等：
   * Windows 10 的窗口就是这份配置原样建出来的，它漂了 Windows 10 就跟着漂。
   */
  it('Windows 平台配置完整复写窗口，只关闭系统标题栏并交给壳按系统版本建窗', () => {
    expect(windowsPlatform).toEqual(
      windows.map((one) =>
        Object.fromEntries(
          Object.entries({ ...one, create: false, decorations: false }).filter(
            ([key]) => key !== 'trafficLightPosition',
          ),
        ),
      ),
    );
  });
});

/**
 * **拖拽要单独授权，`core:default` 不给。**
 *
 * 实测（读这次构建生成的 `acl-manifests.json`）：`core:default` 展开到
 * `core:window:default`，而后者的清单里有 `allow-internal-toggle-maximize`，
 * **没有 `allow-start-dragging`**。于是 `data-tauri-drag-region` 的那段内置脚本照常
 * 触发，`invoke('plugin:window|start_dragging')` 被 ACL 拒掉——界面上没有任何提示，
 * 表现就是"标题栏没了，窗口也拖不动"。双击最大化反而是好的，更难看出问题在哪。
 */
describe('窗口拖得动', () => {
  it('自绘标题栏所需的四个窗口动作都已授权', () => {
    expect(capabilities.permissions).toEqual(
      expect.arrayContaining([
        'core:window:allow-close',
        'core:window:allow-minimize',
        'core:window:allow-toggle-maximize',
        'core:window:allow-start-dragging',
      ]),
    );
  });
});

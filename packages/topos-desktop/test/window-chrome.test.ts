/**
 * 窗口外框的两条硬约束。
 *
 *  1. **macOS 上标题栏交给内容**（`Overlay`）：红绿灯浮在界面上，顶部不再有一条
 *     系统灰带。`Overlay` 在 `tauri-runtime-wry` 里只做两件事——透明标题栏 +
 *     `fullSizeContentView`，**它不隐藏标题**。缺 `hiddenTitle` 的话，"Topos"
 *     四个字会直接压在界面顶部的内容上；这两条必须成对出现。
 *  2. **系统边框不许关。** Windows 与 Linux 上没有红绿灯，`decorations: false`
 *     之后最小化 / 最大化 / 关闭三个按钮**一个都不剩**，而本仓没有自绘的替代品。
 *     那不是「更沉浸」，那是窗口关不掉。要改这一条，先把自绘窗控连同它的用例一起补上。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const conf = JSON.parse(readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')) as {
  app: {
    windows: readonly {
      readonly titleBarStyle?: string;
      readonly hiddenTitle?: boolean;
      readonly decorations?: boolean;
      readonly title?: string;
    }[];
  };
};
const capabilities = JSON.parse(
  readFileSync(path.join(root, 'src-tauri/capabilities/default.json'), 'utf8'),
) as { permissions: readonly string[] };

const windows = conf.app.windows;

describe('沉浸式标题栏', () => {
  it('每个窗口都把 macOS 标题栏铺进内容，并且不再画标题文字', () => {
    expect(windows.length).toBeGreaterThan(0);
    expect(windows.map((one) => [one.titleBarStyle, one.hiddenTitle])).toEqual(
      windows.map(() => ['Overlay', true]),
    );
  });

  it('不关系统边框——那会让 Windows / Linux 上没有任何办法关窗口', () => {
    expect(windows.map((one) => one.decorations ?? true)).toEqual(windows.map(() => true));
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
  it('单独授了 start-dragging——沉浸式标题栏之后它是唯一的拖窗口通道', () => {
    expect(capabilities.permissions).toContain('core:window:allow-start-dragging');
  });
});

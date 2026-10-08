/**
 * 设置弹窗「记忆」那一格由本插件声明（C2-7，design §23.11 方案 A）：清单那一行、vite 的页面入口、
 * iframe 里握手用的界面 id 与运行时注册的贡献四处必须对得上——任何一处漂了，那一格要么不出现，要么点进去连不上。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { MEMORY_SETTINGS_SURFACE } from '@/settings-surface.js';

interface SurfaceRow {
  readonly id: string;
  readonly slot: string;
  readonly entry: string;
  readonly settingsPlacement?: string;
  readonly settingsGroup?: string;
}

async function surfaces(): Promise<readonly SurfaceRow[]> {
  const manifest = JSON.parse(await readFile(path.join(process.cwd(), 'package.json'), 'utf8')) as {
    readonly toposPlugin: { readonly declares: { readonly surfaces: readonly SurfaceRow[] } };
  };
  return manifest.toposPlugin.declares.surfaces;
}

describe('记忆设置界面的清单声明', () => {
  it('恰好一格设置弹窗界面，放在「模型与能力」组', async () => {
    expect(
      (await surfaces()).map(({ id, slot, entry, settingsPlacement, settingsGroup }) => ({
        id,
        slot,
        entry,
        settingsPlacement,
        settingsGroup,
      })),
    ).toEqual([
      {
        id: 'memory-settings',
        slot: 'settings',
        entry: 'dist/surface-app/index.html',
        settingsPlacement: 'pane',
        settingsGroup: 'model',
      },
    ]);
  });

  it('iframe 入口握手用的界面 id 与清单一致，页面入口指向它', async () => {
    const [row] = await surfaces();
    const standalone = await readFile(
      path.join(process.cwd(), 'src/surface/standalone.tsx'),
      'utf8',
    );
    const html = await readFile(path.join(process.cwd(), 'surface/index.html'), 'utf8');

    expect(standalone).toContain(`connectPluginSurface('${row?.id ?? ''}')`);
    expect(MEMORY_SETTINGS_SURFACE.id).toBe(row?.id);
    expect(html).toContain('src="../src/surface/standalone.tsx"');
  });
});

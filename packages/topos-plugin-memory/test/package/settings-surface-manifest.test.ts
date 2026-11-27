/**
 * 设置弹窗「记忆」那一格由本插件声明（C2-7，design §23.13 方案 A）：清单那一行、vite 的页面入口、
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
  readonly execution?: string;
  readonly settingsPlacement?: string;
  readonly settingsGroup?: string;
  readonly settingsOrder?: number;
}

async function surfaces(): Promise<readonly SurfaceRow[]> {
  const manifest = JSON.parse(await readFile(path.join(process.cwd(), 'package.json'), 'utf8')) as {
    readonly toposPlugin: { readonly declares: { readonly surfaces: readonly SurfaceRow[] } };
  };
  return manifest.toposPlugin.declares.surfaces;
}

describe('记忆设置界面的清单声明', () => {
  it('恰好一格设置弹窗界面，按声明进入工具与数据组', async () => {
    expect(
      (await surfaces()).map(
        ({ id, slot, entry, execution, settingsPlacement, settingsGroup, settingsOrder }) => ({
          id,
          slot,
          entry,
          execution,
          settingsPlacement,
          settingsGroup,
          settingsOrder,
        }),
      ),
    ).toEqual([
      {
        id: 'memory-settings',
        slot: 'settings',
        entry: 'dist/surface-app/embedded.js',
        execution: 'embedded',
        settingsPlacement: 'pane',
        settingsGroup: 'data-security',
        settingsOrder: 60,
      },
    ]);
  });

  it('独立调试入口握手用的界面 id 与清单一致', async () => {
    const [row] = await surfaces();
    const standalone = await readFile(
      path.join(process.cwd(), 'src/surface/standalone.tsx'),
      'utf8',
    );
    const html = await readFile(path.join(process.cwd(), 'surface/index.html'), 'utf8');

    expect(standalone).toContain(
      `connectPluginSurface('${row?.id ?? ''}', { waitForThemeCommit: true })`,
    );
    expect(MEMORY_SETTINGS_SURFACE.id).toBe(row?.id);
    expect(html).toContain('src="../src/surface/standalone.tsx"');
  });

  it('嵌入式产物由插件自己构建', async () => {
    const manifest = JSON.parse(
      await readFile(path.join(process.cwd(), 'package.json'), 'utf8'),
    ) as {
      readonly scripts: { readonly build: string };
    };
    const embedded = await readFile(path.join(process.cwd(), 'src/surface/embedded.ts'), 'utf8');

    expect(manifest.scripts.build).toContain('--mode embedded');
    expect(embedded).toContain('mountPluginSurface');
  });
});

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { APP_THEME_SURFACE } from '@/browser.js';

interface ManifestSurface {
  readonly id: string;
  readonly title: string;
  readonly settingsPlacement?: string;
  readonly settingsGroup?: string;
  readonly description?: string;
}

async function manifestSurface(): Promise<ManifestSurface> {
  const manifest = JSON.parse(await readFile(path.join(process.cwd(), 'package.json'), 'utf8')) as {
    readonly toposPlugin: {
      readonly declares: { readonly surfaces: readonly ManifestSurface[] };
    };
  };
  const surface = manifest.toposPlugin.declares.surfaces.find(
    (candidate) => candidate.id === APP_THEME_SURFACE.id,
  );
  if (surface === undefined) {
    throw new Error(`插件清单缺少 ${APP_THEME_SURFACE.id} surface。`);
  }
  return surface;
}

describe('应用主题设置界面注册', () => {
  it('通过通用协议进入设置的偏好设置分组', () => {
    expect(APP_THEME_SURFACE).toMatchObject({
      settingsPlacement: 'pane',
      settingsGroup: 'preferences',
      description: '主题、壁纸、字体与动效',
    });
  });

  it('发布清单与运行时注册使用同一组入口元数据', async () => {
    const surface = await manifestSurface();

    expect({
      id: surface.id,
      title: surface.title,
      settingsPlacement: surface.settingsPlacement,
      settingsGroup: surface.settingsGroup,
      description: surface.description,
    }).toEqual({
      id: APP_THEME_SURFACE.id,
      title: APP_THEME_SURFACE.title,
      settingsPlacement: APP_THEME_SURFACE.settingsPlacement,
      settingsGroup: APP_THEME_SURFACE.settingsGroup,
      description: APP_THEME_SURFACE.description,
    });
  });
});

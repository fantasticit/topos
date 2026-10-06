import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

describe('桌面宠物插件清单', () => {
  it('安装工具声明完整展示 descriptor', async () => {
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const manifest = JSON.parse(text).toposPlugin as {
      readonly declares: {
        readonly tools: readonly {
          readonly id: string;
          readonly title?: string;
          readonly icon?: unknown;
          readonly presentation?: unknown;
        }[];
      };
    };

    expect(
      manifest.declares.tools.map((tool) => ({
        id: tool.id,
        complete:
          tool.title !== undefined && tool.icon !== undefined && tool.presentation !== undefined,
      })),
    ).toEqual([{ id: 'desktop_pet_install', complete: true }]);
  });

  it('声明旧偏好文档到 owner 私有设置的迁移边界', async () => {
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const manifest = JSON.parse(text).toposPlugin as {
      readonly migration?: {
        readonly entry: string;
        readonly legacySources: readonly unknown[];
        readonly targets: readonly unknown[];
      };
    };

    expect(manifest.migration).toEqual({
      entry: 'dist/migrate.js',
      legacySources: [
        {
          id: 'legacy-desktop-pet-preferences',
          locator: 'doc:plugins/desktop-pet/preferences.json',
          selectors: [''],
          required: false,
        },
        {
          id: 'desktop-pet-owner-settings',
          locator: 'doc:plugin-settings/desktop-pet.json',
          selectors: [''],
          required: false,
        },
      ],
      targets: [{ locator: 'doc:plugin-settings/desktop-pet.json', selectors: [''] }],
    });
  });
});

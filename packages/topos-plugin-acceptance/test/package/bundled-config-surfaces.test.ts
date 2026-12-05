/**
 * 四个 owner 的配置界面走插件页二级页（settings 槽、plugin 放置），不再占 route 槽；
 * 日常页面仅按清单声明导航位置（topos-plugin-config-subpage 裁决 1、7、8）。
 * 只看清单声明，不经过平台代码。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

interface Surface {
  readonly id: string;
  readonly slot: string;
  readonly layout?: string;
  readonly lifecycle?: string;
  readonly execution?: string;
  readonly settingsPlacement?: string;
  readonly settingsGroup?: string;
  readonly navPlacement?: string;
  readonly order?: number;
}

const PACKAGES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function surfacesOf(pkg: string): readonly Surface[] {
  const manifest = JSON.parse(
    readFileSync(path.join(PACKAGES_DIR, pkg, 'package.json'), 'utf8'),
  ) as { toposPlugin: { declares: { surfaces: readonly Surface[] } } };
  return manifest.toposPlugin.declares.surfaces;
}

const CONFIG_OWNERS = [
  ['topos-plugin-assistant-channels', 'assistants'],
  ['topos-plugin-mcp', 'mcp'],
  ['topos-plugin-wiki', 'wiki'],
] as const;

describe('配置界面迁入插件页二级页', () => {
  it.each(CONFIG_OWNERS)('%s 的 %s 是 plugin 放置的 settings 页面，且不再有 route', (pkg, id) => {
    const surfaces = surfacesOf(pkg);
    const config = surfaces.find((one) => one.id === id);
    expect(config).toMatchObject({
      slot: 'settings',
      settingsPlacement: 'plugin',
      layout: 'page',
      lifecycle: 'runtime',
      execution: 'embedded',
    });
    expect(surfaces.filter((one) => one.slot === 'route')).toEqual([]);
    expect(
      surfaces.filter(
        (one) =>
          one.slot === 'settings' &&
          (one.settingsPlacement === undefined || one.settingsPlacement === 'plugin'),
      ),
    ).toHaveLength(1);
  });

  // 本机编程助手设置页按用户裁决（topos-local-engines-ease 切片 B，D-B1）挪进模型分组：
  // 仍逐字段钉住，只是放置从插件页改为设置窗格的模型组。
  it('topos-plugin-local-engines 的 local-engines-settings 是模型分组里的 pane 设置页，且不再有 route', () => {
    const surfaces = surfacesOf('topos-plugin-local-engines');
    expect(surfaces.find((one) => one.id === 'local-engines-settings')).toMatchObject({
      slot: 'settings',
      settingsPlacement: 'pane',
      settingsGroup: 'model',
      layout: 'page',
      lifecycle: 'runtime',
      execution: 'embedded',
    });
    expect(surfaces.filter((one) => one.slot === 'route')).toEqual([]);
    expect(surfaces.filter((one) => one.slot === 'settings')).toHaveLength(1);
  });
});

describe('日常页面声明导航位置', () => {
  it('仅自动化保留一级，其他日常入口缺省进入更多', () => {
    for (const [pkg, id] of [
      ['topos-plugin-team', 'agent-collaboration'],
      ['topos-plugin-artifact', 'library'],
      ['topos-plugin-calendar', 'personal-calendar'],
      ['topos-plugin-skill', 'skills'],
    ]) {
      expect(surfacesOf(pkg!).find((one) => one.id === id)?.navPlacement).toBeUndefined();
    }
    expect(
      surfacesOf('topos-plugin-automation').find((one) => one.id === 'automation'),
    ).toMatchObject({ slot: 'route', navPlacement: 'primary', order: 20 });
  });
});

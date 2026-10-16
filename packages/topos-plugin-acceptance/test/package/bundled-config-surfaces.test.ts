/**
 * 四个 owner 的配置界面走插件页二级页（settings 槽、plugin 放置），不再占 route 槽；
 * 日常页面（智能体、定时任务）各自声明一级入口（topos-plugin-config-subpage 裁决 1、7、8）。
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
  ['topos-plugin-external-agent', 'agent-runtimes'],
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
});

describe('日常页面声明一级入口', () => {
  it('智能体 200、定时任务 300：顺序只来自声明的 order', () => {
    expect(
      surfacesOf('topos-plugin-team').find((one) => one.id === 'agent-collaboration'),
    ).toMatchObject({
      slot: 'route',
      navPlacement: 'primary',
      order: 200,
    });
    expect(
      surfacesOf('topos-plugin-automation').find((one) => one.id === 'automation'),
    ).toMatchObject({
      slot: 'route',
      navPlacement: 'primary',
      order: 300,
    });
  });
});

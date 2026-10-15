import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

interface PrimaryRoute {
  readonly owner: string;
  readonly surface: string;
  readonly order: number;
}

async function bundledPrimaryRoutes(): Promise<readonly PrimaryRoute[]> {
  const packagesRoot = path.resolve(process.cwd(), '..');
  const directories = await readdir(packagesRoot, { withFileTypes: true });
  const routes: PrimaryRoute[] = [];
  for (const directory of directories) {
    if (!directory.isDirectory() || !directory.name.startsWith('topos-plugin-')) {
      continue;
    }
    const manifestPath = path.join(packagesRoot, directory.name, 'package.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
      readonly name?: string;
      readonly toposPlugin?: {
        readonly declares?: {
          readonly surfaces?: readonly {
            readonly id?: string;
            readonly navPlacement?: string;
            readonly order?: number;
          }[];
        };
      };
    };
    for (const surface of manifest.toposPlugin?.declares?.surfaces ?? []) {
      if (
        surface.navPlacement === 'primary' &&
        typeof surface.id === 'string' &&
        typeof surface.order === 'number'
      ) {
        routes.push({
          owner: manifest.name ?? directory.name,
          surface: surface.id,
          order: surface.order,
        });
      }
    }
  }
  return routes;
}

/** 平台自有的「插件」入口占的位置（`@topos/app` 的 `PRIMARY_NAV_ORDER.catalog`），插件声明不得占用。 */
const PLATFORM_CATALOG_ORDER = 50;

describe('随应用发布的一级插件导航顺序', () => {
  it('侧栏顺序：我的文件、（平台）插件、技能、智能体、定时任务', async () => {
    const routes = await bundledPrimaryRoutes();
    const sequence = [
      ...routes.map((route) => ({ key: route.surface, order: route.order })),
      { key: '<platform:catalog>', order: PLATFORM_CATALOG_ORDER },
    ]
      .sort((a, b) => a.order - b.order)
      .map((one) => one.key);
    expect(sequence).toEqual([
      'library',
      '<platform:catalog>',
      'skills',
      'agent-collaboration',
      'automation',
    ]);
  });

  it('没有插件声明占用平台入口的位置', async () => {
    const routes = await bundledPrimaryRoutes();
    expect(routes.filter((route) => route.order === PLATFORM_CATALOG_ORDER)).toEqual([]);
  });

  it('每个 primary order 全局唯一，避免两个 owner 争用同一个固定位置', async () => {
    const routes = await bundledPrimaryRoutes();
    const byOrder = new Map<number, PrimaryRoute[]>();
    for (const route of routes) {
      byOrder.set(route.order, [...(byOrder.get(route.order) ?? []), route]);
    }
    const conflicts = [...byOrder.entries()]
      .filter(([, entries]) => entries.length > 1)
      .map(([order, entries]) => ({
        order,
        owners: entries.map((entry) => `${entry.owner}:${entry.surface}`).sort(),
      }));

    expect(conflicts).toEqual([]);
  });
});

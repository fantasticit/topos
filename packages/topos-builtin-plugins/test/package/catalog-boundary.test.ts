import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { BUILTIN_PLUGIN_MODULES } from '@/catalog';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
  name: string;
  dependencies?: Readonly<Record<string, string>>;
  exports?: Readonly<Record<string, unknown>>;
};

describe('官方插件目录的包边界', () => {
  it('使用唯一的发行目录包名', () => {
    expect(manifest.name).toBe('@topos/builtin-plugins');
  });

  it('只依赖已经迁移进目录的具体插件', () => {
    const pluginDependencies = Object.keys(manifest.dependencies ?? {}).filter((name) =>
      name.startsWith('@topos/plugin-'),
    );
    expect(pluginDependencies.sort()).toEqual(
      BUILTIN_PLUGIN_MODULES.map((plugin) => plugin.manifest.id).sort(),
    );
  });

  it('UI 使用独立包入口，不经 Node 目录聚合', () => {
    expect(manifest.exports?.['./ui']).toEqual({
      types: './dist/ui.d.ts',
      import: './dist/ui.js',
    });
    const ui = readFileSync(path.join(packageRoot, 'src/ui.ts'), 'utf8');
    const node = readFileSync(path.join(packageRoot, 'src/index.ts'), 'utf8');
    expect(ui).not.toMatch(/(?:node:|plugin-automation\/node|\.\/catalog)/);
    expect(node).not.toContain('./ui');
  });
});

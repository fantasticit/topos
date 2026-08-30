import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { sidecarWorkspacePackages } from '../scripts/sidecar-workspace-packages.mjs';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
async function repository(
  packages: readonly {
    dir: string;
    name: string;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  }[],
) {
  const root = await mkdtemp(path.join(tmpdir(), 'sidecar-workspace-'));
  roots.push(root);
  for (const one of packages) {
    const at = path.join(root, 'packages', one.dir);
    await mkdir(at, { recursive: true });
    await writeFile(path.join(at, 'package.json'), JSON.stringify(one));
  }
  return root;
}
it('从包名而非目录名推workspace闭包，新插件自动进入而开发依赖不进入', async () => {
  const root = await repository([
    {
      dir: 'shell',
      name: '@topos/host',
      dependencies: { '@topos/core': 'workspace:*', '@topos/builtin-plugins': 'workspace:*' },
      devDependencies: { '@fixture/test-only': 'workspace:*' },
    },
    { dir: 'kernel', name: '@topos/core' },
    {
      dir: 'catalog',
      name: '@topos/builtin-plugins',
      dependencies: { '@fixture/future': 'workspace:*' },
    },
    {
      dir: 'future',
      name: '@fixture/future',
      dependencies: {
        '@topos/core': 'workspace:*',
        '@topos/ui-extension': 'workspace:*',
        external: '^1',
      },
    },
    { dir: 'ui', name: '@topos/ui-extension' },
    { dir: 'tests', name: '@fixture/test-only' },
  ]);
  const result = sidecarWorkspacePackages(root);
  expect(result).toEqual(
    expect.arrayContaining([
      { dir: 'shell', name: '@topos/host' },
      { dir: 'kernel', name: '@topos/core' },
      { dir: 'catalog', name: '@topos/builtin-plugins' },
      { dir: 'future', name: '@fixture/future' },
      { dir: 'ui', name: '@topos/ui-extension' },
    ]),
  );
  expect(result).toHaveLength(5);
  expect(Object.isFrozen(result)).toBe(true);
});
it('缺失的workspace声明当场拒绝，不静默铺半棵树', async () => {
  const root = await repository([
    { dir: 'shell', name: '@topos/host', dependencies: { missing: 'workspace:*' } },
  ]);
  expect(() => sidecarWorkspacePackages(root)).toThrow(/missing/u);
});
it('workspace循环依赖给出完整循环，不无限递归或遗漏一环', async () => {
  const root = await repository([
    { dir: 'shell', name: '@topos/host', dependencies: { child: 'workspace:*' } },
    { dir: 'child', name: 'child', dependencies: { '@topos/host': 'workspace:*' } },
  ]);
  expect(() => sidecarWorkspacePackages(root)).toThrow(/@topos\/host.*child.*@topos\/host/u);
});
it('重复包名不能由目录遍历顺序决定发行内容', async () => {
  const root = await repository([
    { dir: 'one', name: '@topos/host' },
    { dir: 'two', name: '@topos/host' },
  ]);
  expect(() => sidecarWorkspacePackages(root)).toThrow(/@topos\/host/u);
});

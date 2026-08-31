import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { stageExternalRuntimeDependencies } from '../scripts/stage-runtime-dependencies.mjs';

async function manifest(root: string, name: string, dependencies: Record<string, string> = {}) {
  await mkdir(root, { recursive: true });
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ name, dependencies }));
}

it('菱形依赖只复制一份共同包，版本冲突保留消费者私有绑定', async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), 'topos-dependency-graph-'));
  const root = await realpath(temporary);
  try {
    const consumer = path.join(root, 'packages', 'fixture');
    const modules = path.join(consumer, 'node_modules');
    await manifest(consumer, 'fixture', { left: '1', right: '1', 'z-isolated': '1' });
    await manifest(path.join(modules, 'left'), 'left', { common: '1' });
    await manifest(path.join(modules, 'right'), 'right', { common: '1' });
    await manifest(path.join(modules, 'common'), 'common');
    await manifest(path.join(modules, 'z-isolated'), 'z-isolated', { common: '2' });
    await manifest(path.join(modules, 'z-isolated', 'node_modules', 'common'), 'common');
    const copies: { from: string; to: string }[] = [];
    const output = path.join(root, 'output');
    await stageExternalRuntimeDependencies({
      repoRoot: root,
      packages: [{ dir: 'fixture', name: '@topos/host' }],
      copy: async (from: string, to: string) => {
        copies.push({ from, to });
        await cp(from, path.join(output, to), { recursive: true });
      },
    });
    expect(copies.filter((copy) => copy.from === path.join(modules, 'common'))).toHaveLength(1);
    expect(copies).toHaveLength(5);
    const bindings = new Map(copies.map((copy) => [copy.to, copy.from]));
    const resolve = (consumerPath: string, name: string): string | undefined => {
      const require_ = createRequire(path.join(output, consumerPath, 'package.json'));
      const resolved = require_.resolve(`${name}/package.json`);
      return bindings.get(path.relative(output, path.dirname(resolved)));
    };
    expect(resolve('node_modules/left', 'common')).toBe(path.join(modules, 'common'));
    expect(resolve('node_modules/right', 'common')).toBe(path.join(modules, 'common'));
    expect(resolve('node_modules/z-isolated', 'common')).toBe(
      path.join(modules, 'z-isolated', 'node_modules', 'common'),
    );
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

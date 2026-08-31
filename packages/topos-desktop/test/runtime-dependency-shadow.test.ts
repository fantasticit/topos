import { cp, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { stageExternalRuntimeDependencies } from '../scripts/stage-runtime-dependencies.mjs';

async function pkg(
  root: string,
  name: string,
  version: string,
  dependencies: Record<string, string> = {},
) {
  await mkdir(root, { recursive: true });
  await writeFile(
    path.join(root, 'package.json'),
    JSON.stringify({ name, version, dependencies, main: 'index.cjs' }),
  );
  await writeFile(path.join(root, 'index.cjs'), `module.exports = ${JSON.stringify(version)};`);
}

it.each(['host-root', 'late-parent'])(
  '后续父级依赖不能覆盖先前子包的解析：%s',
  async (scenario) => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'topos-dependency-shadow-'));
    const root = await realpath(temporary);
    try {
      const core = path.join(root, 'packages/core');
      const host = path.join(root, 'packages/host');
      await pkg(
        core,
        '@topos/core',
        '1',
        scenario === 'host-root' ? { a: '1' } : { b: '0', x: '1' },
      );
      await pkg(host, '@topos/host', '1', scenario === 'host-root' ? { x: '2' } : {});
      await pkg(path.join(core, 'node_modules/a'), 'a', '1', { x: '1' });
      await pkg(path.join(core, 'node_modules/b'), 'b', '0');
      await pkg(path.join(core, 'node_modules/x'), 'x', '1');
      await pkg(path.join(host, 'node_modules/x'), 'x', '2');
      const owner = path.join(root, 'packages/owner');
      await pkg(owner, '@topos/owner', '1', { b: '1', x: '2' });
      await pkg(path.join(owner, 'node_modules/b'), 'b', '1', { x: '1' });
      await mkdir(path.join(owner, 'node_modules/b/node_modules'), { recursive: true });
      await symlink(
        path.join(core, 'node_modules/x'),
        path.join(owner, 'node_modules/b/node_modules/x'),
        'dir',
      );
      await pkg(path.join(owner, 'node_modules/x'), 'x', '2');
      const output = path.join(root, 'output');
      const packages = [
        { dir: 'core', name: '@topos/core' },
        { dir: 'host', name: '@topos/host' },
      ];
      if (scenario === 'late-parent') {
        packages.push({ dir: 'owner', name: '@topos/owner' });
      }
      await stageExternalRuntimeDependencies({
        repoRoot: root,
        packages,
        copy: async (from: string, to: string) => {
          await cp(from, path.join(output, to), {
            recursive: true,
            filter: (source) => path.basename(source) !== 'node_modules',
          });
        },
      });
      const requireFrom = (consumer: string) =>
        createRequire(path.join(output, consumer, 'package.json'));
      if (scenario === 'host-root') {
        expect(requireFrom('')('x')).toBe('2');
        const a = requireFrom('node_modules/@topos/core').resolve('a');
        expect(createRequire(a)('x')).toBe('1');
      } else {
        const b = requireFrom('node_modules/@topos/owner').resolve('b');
        expect(createRequire(b)('x')).toBe('1');
        expect(requireFrom('node_modules/@topos/owner')('x')).toBe('2');
      }
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  },
);

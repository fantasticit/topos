import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { stageExternalRuntimeDependencies } from '../scripts/stage-runtime-dependencies.mjs';

it.each([
  ['import-only', { type: 'module', exports: { '.': { import: './index.js' } } }],
  ['buffer', { main: 'index.js' }],
  ['subpath-only', { exports: { './package.json': './package.json' } }],
  ['private-manifest', { exports: { '.': './index.js' } }],
])('装配明确声明的 npm 包 %s，不误用内置模块或遗漏受限导出', async (name, fields) => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-dependency-'));
  try {
    const host = path.join(root, 'packages', 'topos-host');
    const dependency = path.join(host, 'node_modules', name);
    await mkdir(dependency, { recursive: true });
    await writeFile(
      path.join(host, 'package.json'),
      JSON.stringify({ dependencies: { [name]: '1.0.0' } }),
    );
    await writeFile(
      path.join(dependency, 'package.json'),
      JSON.stringify({ name, version: '1.0.0', ...fields }),
    );
    await writeFile(path.join(dependency, 'index.js'), 'module.exports = { marker: 1 };');
    const staged: string[] = [];
    await stageExternalRuntimeDependencies({
      repoRoot: root,
      packages: [{ dir: 'topos-host', name: '@topos/host' }],
      copy: async (source: string, target: string) => {
        expect(await readFile(path.join(source, 'index.js'), 'utf8')).toContain('marker');
        staged.push(target);
      },
    });
    expect(staged).toEqual([path.join('node_modules', name)]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

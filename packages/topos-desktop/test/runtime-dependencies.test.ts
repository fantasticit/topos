import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { stageExternalRuntimeDependencies } from '../scripts/stage-runtime-dependencies.mjs';

it.each([true, false])(
  '依赖只提供子路径、不提供包根入口时仍能复制包根（公开清单：%s）',
  async (manifestExport) => {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-dependency-'));
    try {
      const consumer = path.join(root, 'packages', 'fixture');
      const source = path.join(consumer, 'node_modules', 'fixture-lib');
      await mkdir(source, { recursive: true });
      await writeFile(
        path.join(consumer, 'package.json'),
        JSON.stringify({ name: 'fixture', dependencies: { 'fixture-lib': '1.0.0' } }),
      );
      await writeFile(
        path.join(source, 'package.json'),
        JSON.stringify({
          name: 'fixture-lib',
          version: '1.0.0',
          type: 'module',
          exports: {
            './helper': './helper.js',
            ...(manifestExport ? { './package.json': './package.json' } : {}),
          },
        }),
      );
      await writeFile(path.join(source, 'helper.js'), 'export const value = 1;');
      const copies: { from: string; to: string }[] = [];
      await stageExternalRuntimeDependencies({
        repoRoot: root,
        packages: [{ dir: 'fixture', name: '@topos/host' }],
        copy: async (from: string, to: string) => {
          copies.push({ from, to });
        },
      });
      expect(copies).toEqual([
        { from: await realpath(source), to: path.join('node_modules', 'fixture-lib') },
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

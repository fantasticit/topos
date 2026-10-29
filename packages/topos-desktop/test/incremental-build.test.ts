/**
 * 打包与 dev 的构建按**输入内容**复用。这一档钉的是「输入」覆盖面——漏一项，
 * 输入变了也会安静地复用旧产物，那正是 `prepare-bundle.mjs` 文件头那次事故的形状。
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { prepareBundle } from '../scripts/prepare-bundle.mjs';
import {
  bundleStep,
  rebuildRequested,
  runtimeStep,
  appStep,
} from '../scripts/incremental-build.mjs';

let repo: string;

function write(relative: string, content: string): void {
  const file = path.join(repo, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

const manifest = (name: string, dependencies: Record<string, string> = {}) =>
  JSON.stringify({ name, scripts: { build: 'tsc' }, dependencies });

beforeAll(() => {
  repo = mkdtempSync(path.join(tmpdir(), 'topos-incremental-'));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  write('.gitignore', 'dist/\n');
  write('package.json', '{"name":"root"}');
  write('pnpm-lock.yaml', 'lockfileVersion: 9\n');
  write('README.md', '说明\n');
  write('distribution/topos-plugin-bundles.json', '{}');
  write('tools/copy-ui-styles.mjs', '// 构建脚本\n');
  write(
    'packages/topos-host/package.json',
    manifest('@topos/host', { '@topos/ui': 'workspace:*' }),
  );
  write('packages/topos-host/src/index.ts', 'export {};\n');
  write('packages/topos-host/test/a.test.ts', 'test\n');
  write('packages/topos-ui/package.json', manifest('@topos/ui'));
  write('packages/topos-ui/src/index.ts', 'export {};\n');
  write('packages/topos-app/package.json', manifest('@topos/app', { '@topos/ui': 'workspace:*' }));
  write('packages/topos-app/src/main.ts', 'export {};\n');
  write('packages/topos-desktop/package.json', manifest('topos-desktop'));
  write('packages/topos-desktop/scripts/prepare-bundle.mjs', '// 脚本\n');
  execFileSync('git', ['add', '-A'], { cwd: repo });
});

afterAll(() => {
  rmSync(repo, { recursive: true, force: true });
});

const runtimeInputs = () => runtimeStep(() => undefined, repo, ['@topos/host']).inputs();

/** 改一个文件，看摘要变没变，再改回去。 */
async function changes(relative: string, content: string, inputs = runtimeInputs) {
  const before = await inputs();
  const file = path.join(repo, relative);
  const original = (() => {
    try {
      return execFileSync('cat', [file], { encoding: 'utf8' });
    } catch {
      return undefined;
    }
  })();
  write(relative, content);
  const after = await inputs();
  if (original === undefined) {
    rmSync(file);
  } else {
    write(relative, original);
  }
  return before !== after;
}

describe('运行时闭包构建的输入', () => {
  it('闭包里不在清单上的依赖包改了源码也算变化', async () => {
    expect(await changes('packages/topos-ui/src/index.ts', 'export const x = 1;\n')).toBe(true);
  });

  it('锁文件、发行清单、构建工具与打包脚本自身改了都算变化', async () => {
    expect([
      await changes('pnpm-lock.yaml', 'lockfileVersion: 9\n# x\n'),
      await changes('distribution/topos-plugin-bundles.json', '{"x":1}'),
      await changes('tools/copy-ui-styles.mjs', '// 改了\n'),
      await changes('packages/topos-desktop/scripts/prepare-bundle.mjs', '// 改了\n'),
    ]).toEqual([true, true, true, true]);
  });

  it('只改包内测试或根说明文档不触发重建', async () => {
    expect([
      await changes('packages/topos-host/test/a.test.ts', 'changed\n'),
      await changes('README.md', '改了\n'),
    ]).toEqual([false, false]);
  });
});

describe('界面与铺包的输入', () => {
  it('界面依赖的产物变了，界面要重建', async () => {
    const inputs = () => appStep(() => undefined, repo).inputs();
    expect(await changes('packages/topos-ui/dist/index.js', 'built\n', inputs)).toBe(true);
  });

  it('铺包的输入随目标三元组与上游产物变化', async () => {
    const runtime = { reused: false, input: 'i', output: 'o' };
    const of = (triple: string, upstream = runtime) =>
      bundleStep(triple, upstream, () => undefined, repo).inputs();

    expect([
      (await of('aarch64-apple-darwin')) !== (await of('x86_64-pc-windows-msvc')),
      (await of('aarch64-apple-darwin')) !==
        (await of('aarch64-apple-darwin', { ...runtime, output: 'o2' })),
    ]).toEqual([true, true]);
  });

  it('上游构建没写戳（摘要未知）时，铺包输入算不出来，因而一定重铺', async () => {
    const unknown = { reused: false, input: undefined, output: undefined };
    await expect(
      bundleStep('aarch64-apple-darwin', unknown, () => undefined, repo).inputs(),
    ).rejects.toThrow();
  });
});

describe('强制重建的开关', () => {
  it('`--rebuild` 或 `TOPOS_REBUILD=1` 任一即强制', () => {
    expect([
      rebuildRequested(['--rebuild'], {}),
      rebuildRequested([], { TOPOS_REBUILD: '1' }),
      rebuildRequested([], {}),
    ]).toEqual([true, true, false]);
  });
});

describe('prepareBundle 把两次构建都交给缓存层', () => {
  it('先运行时闭包、再界面，各是一步可复用的构建', async () => {
    const keys: string[] = [];
    await prepareBundle('aarch64-apple-darwin', () => undefined, {
      step: async (spec: { key: string; build: () => unknown }) => {
        keys.push(spec.key);
        await spec.build();
        return { reused: false, input: undefined, output: undefined };
      },
    });

    expect(keys).toEqual(['runtime-packages', 'app']);
  });
});

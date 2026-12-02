/**
 * 永不随包的传递依赖（`topos.runtimeDependencyOmissions`）：整枝跳过、不触发目标平台变体断言、
 * 名单只能列闭包里遇到的名字、别的插件的闭包遇到却没声明时拒绝。中性夹具包，不含任何真实包名。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { stageRuntimeDependencies } from '@/index.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

interface FixturePackage {
  readonly name: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly optionalDependencies?: Readonly<Record<string, string>>;
  readonly os?: readonly string[];
}

async function writePackage(dir: string, manifest: Record<string, unknown>): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'package.json'), JSON.stringify(manifest));
  await writeFile(path.join(dir, 'index.js'), 'module.exports = 1;\n');
}

/** 工作区：若干插件（packages/<dir>）与根 node_modules 里装着的若干包。 */
async function workspace(
  plugins: readonly { readonly dir: string; readonly manifest: Record<string, unknown> }[],
  installed: readonly FixturePackage[],
): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-runtime-omit-'));
  roots.push(root);
  for (const plugin of plugins) {
    await writePackage(path.join(root, 'packages', plugin.dir), plugin.manifest);
  }
  for (const one of installed) {
    await writePackage(path.join(root, 'node_modules', one.name), {
      version: '1.0.0',
      main: 'index.js',
      ...one,
    });
  }
  return root;
}

const TARGET = { os: 'linux', cpu: 'x64' };

/** 主包按平台可选地带着变体：本机只装了不适用于目标的那一份，目标那一份没装。 */
const INSTALLED: readonly FixturePackage[] = [
  {
    name: 'carrier',
    dependencies: { helper: '1.0.0' },
    optionalDependencies: { 'carrier-linux-x64': '1.0.0', 'carrier-darwin-arm64': '1.0.0' },
  },
  { name: 'helper' },
  { name: 'carrier-darwin-arm64', os: ['darwin'] },
];

function plugin(dir: string, omissions?: readonly string[]) {
  return {
    dir,
    manifest: {
      name: `@fixture/${dir}`,
      version: '1.0.0',
      dependencies: { carrier: '1.0.0' },
      topos: {
        runtimeDependencies: ['carrier'],
        ...(omissions === undefined ? {} : { runtimeDependencyOmissions: omissions }),
      },
    },
  };
}

async function stage(root: string, dirs: readonly string[]): Promise<string[]> {
  const copied: string[] = [];
  await stageRuntimeDependencies({
    repoRoot: root,
    target: TARGET,
    packages: dirs.map((dir) => ({ dir, name: `@fixture/${dir}`, consumer: dir })),
    copy: (source) => {
      copied.push(path.basename(source));
    },
  });
  return copied.sort();
}

const VARIANTS = ['carrier-darwin-arm64', 'carrier-linux-x64'];

describe('永不随包的传递依赖', () => {
  it('没声明省略：目标平台那一份没装，当场拒绝（对照）', async () => {
    const root = await workspace([plugin('one')], INSTALLED);
    await expect(stage(root, ['one'])).rejects.toThrow(/linux-x64/u);
  });

  it('声明省略：变体整枝跳过、不复制，也不因此判为目标变体未安装；其余依赖照常铺', async () => {
    const root = await workspace([plugin('one', VARIANTS)], INSTALLED);
    expect(await stage(root, ['one'])).toEqual(['carrier', 'helper']);
  });

  it('省略一个带子依赖的包：它与它的子依赖都不进目录', async () => {
    const root = await workspace([plugin('one', ['helper', ...VARIANTS])], INSTALLED);
    expect(await stage(root, ['one'])).toEqual(['carrier']);
  });

  it('名单列了不在闭包里的名字：拒绝', async () => {
    const root = await workspace([plugin('one', [...VARIANTS, 'elsewhere'])], INSTALLED);
    await expect(stage(root, ['one'])).rejects.toThrow(/elsewhere/u);
  });

  it('别的插件的闭包也遇到被省略的名字、自己却没声明：拒绝，省略不能顺带剪掉别人的依赖', async () => {
    const root = await workspace(
      [plugin('one', ['helper', ...VARIANTS]), plugin('two', VARIANTS)],
      INSTALLED,
    );
    await expect(stage(root, ['one', 'two'])).rejects.toThrow(/helper/u);
  });

  it('名单形状不对：拒绝', async () => {
    const root = await workspace([plugin('one', ['helper', 'helper'])], INSTALLED);
    await expect(stage(root, ['one'])).rejects.toThrow(/runtimeDependencyOmissions/u);
  });
});

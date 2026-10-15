/**
 * **源码门禁：旧 `toposKernel` 轨与安装来源入口不回到 Host**（design §23.1、§23.2）。
 *
 * 行为那一半在 `test/kernel-track-removed-wire.test.ts`（探针）与
 * `test/installed-root-retired-wire.test.ts`（盘上判据）。这一份守的是行为探针够不着
 * 的那几条：打开工作区那一路在旧轨里本来就不调 core 加载器，只认旧模块自己的账，
 * 所以只有「源码里不再出现」说得清它没回来。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { expect, it } from 'vitest';

const packageRoot = path.resolve(import.meta.dirname, '../..');
const srcRoot = path.join(packageRoot, 'src');

function filesUnder(root: string): string[] {
  return readdirSync(root).flatMap((entry) => {
    const file = path.join(root, entry);
    return statSync(file).isDirectory() ? filesUnder(file) : [file];
  });
}

const LEGACY_TOKENS = [
  'kernelPlugin',
  'kernelExpertPackagesOf',
  'kernel-plugins',
  'kernel-trust',
  'plugin-asset',
  'pluginTrust',
  'plugin.kernel.',
  'installedRoot',
  'materializeHostPluginGeneration',
] as const;

it('Host 源码里不再出现旧 kernel 轨与安装来源入口的任何一个名字', () => {
  const offenders = filesUnder(srcRoot)
    .filter((file) => /\.(?:ts|tsx)$/u.test(file))
    .flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      return LEGACY_TOKENS.filter((token) => text.includes(token)).map(
        (token) => `${path.relative(packageRoot, file)}: ${token}`,
      );
    });

  expect(offenders).toEqual([]);
  for (const removed of [
    'kernel-plugins.ts',
    'kernel-trust.ts',
    'plugin-assets.ts',
    'plugin-generation-projection.ts',
  ]) {
    expect(existsSync(path.join(srcRoot, removed))).toBe(false);
  }
});

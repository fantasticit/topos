import { execFile } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import type { GlobalSetupContext } from 'vitest/node';

import {
  cachedStep,
  rebuildRequested,
  workspaceBuildInputs,
} from '../../../tools/build-fingerprint.mjs';

declare module 'vitest' {
  export interface ProvidedContext {
    trajectoryBundleDirectory: string;
  }
}

const packages = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const repoRoot = path.resolve(packages, '..');
const surfaceRoot = path.join(packages, 'topos-plugin-trajectory');
const run = promisify(execFile);

/**
 * 轨迹嵌入产物的缓存根。住在本包被忽略的 `node_modules/.cache/` 下：只属于这一棵源码树，
 * 不进版本库，删掉它等于强制重编。
 */
export const TRAJECTORY_BUNDLE_CACHE = path.join(
  packages,
  'topos-plugin-acceptance',
  'node_modules',
  '.cache',
  'trajectory-embedded',
);

/**
 * 这次嵌入构建的全部输入：轨迹包与其工作区依赖闭包的源码、依赖的 `dist`（vite 经
 * `node_modules` 读的就是它们）、仓库级配置与锁文件、`tools/` 里的构建插件、本文件自身、
 * Node 版本与依赖安装状态。任何一项读不到就抛，调用方据此重编。
 */
export function trajectoryBundleInputs(root = repoRoot): Promise<string> {
  return workspaceBuildInputs(
    root,
    ['@topos/plugin-trajectory'],
    [
      'packages/topos-plugin-acceptance/package.json',
      'packages/topos-plugin-acceptance/test/prepare-trajectory-browser.ts',
    ],
  );
}

async function buildEmbedded(outDir: string): Promise<void> {
  await run(
    process.execPath,
    [
      path.join(packages, 'topos-plugin-acceptance/node_modules/vite/bin/vite.js'),
      'build',
      '--config',
      path.join(surfaceRoot, 'vite.surface.config.ts'),
      '--mode',
      'embedded',
      '--outDir',
      outDir,
      '--logLevel',
      'silent',
    ],
    {
      cwd: surfaceRoot,
      env: { ...process.env, NODE_ENV: 'production' },
      maxBuffer: 10_000_000,
      timeout: 300_000,
    },
  );
}

export interface TrajectoryBundleOptions {
  readonly cacheRoot?: string;
  readonly inputs?: () => Promise<string>;
  readonly build?: (outDir: string) => Promise<void>;
  readonly force?: boolean;
}

/**
 * 输入摘要与产物摘要都和上次一致时复用缓存里的产物目录，否则清空重编。
 * 判据只认内容（`tools/build-fingerprint.mjs`），不认时间戳；`TOPOS_REBUILD=1` 强制重编。
 */
export async function prepareTrajectoryBundle(
  options: TrajectoryBundleOptions = {},
): Promise<string> {
  const cacheRoot = options.cacheRoot ?? TRAJECTORY_BUNDLE_CACHE;
  const bundle = path.join(cacheRoot, 'bundle');
  const build = options.build ?? buildEmbedded;
  await cachedStep({
    name: '轨迹嵌入产物',
    stampFile: path.join(cacheRoot, 'stamp.json'),
    inputs: options.inputs ?? (() => trajectoryBundleInputs()),
    outputs: () => [bundle],
    build: async () => {
      await rm(bundle, { recursive: true, force: true });
      await mkdir(bundle, { recursive: true });
      await build(bundle);
    },
    force: options.force ?? rebuildRequested(),
    log: () => undefined,
  });
  return bundle;
}

export default async function setup(project: GlobalSetupContext): Promise<void> {
  // 产物按输入摘要复用，测试只读它；不再在收尾时删除，下一次同输入的运行直接拿来用。
  project.provide('trajectoryBundleDirectory', await prepareTrajectoryBundle());
}

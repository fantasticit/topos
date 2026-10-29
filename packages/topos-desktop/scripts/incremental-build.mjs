/**
 * 打包与 dev 的三步构建按**输入内容哈希**复用：运行时闭包、界面、铺包。
 *
 * 判据与戳的写法在 `tools/build-fingerprint.mjs`；这里只回答「每一步的输入是什么、
 * 产物是什么」。**输入宁多勿少**：多算一项只是多建一次，少算一项就是安静地装进旧产物
 * ——`prepare-bundle.mjs` 文件头记的那次事故就是这个形状。
 *
 * 戳写在 `packages/topos-desktop/.build-stamps/`（被 .gitignore 忽略）。干净检出没有戳，
 * 必然全量构建；`--rebuild` 或 `TOPOS_REBUILD=1` 无条件全量（发版流水线不设它，靠干净检出加「没有戳」的断言保证全量）。
 */
import path from 'node:path';

import {
  cachedStep,
  closureDists,
  hashOutputs,
  hashValues,
  installStateDigest,
  workspaceBuildInputs,
} from '../../../tools/build-fingerprint.mjs';
import {
  BINARIES_DIR,
  DESKTOP_RUNTIME_PACKAGES,
  desktopRoot,
  nodeBinarySource,
  nodeVersionForStamp,
  PLUGIN_CATALOG_DIR,
  repoRoot,
  SIDECAR_DIR,
  sidecarBinaryName,
} from './build-sidecar.mjs';

export const STAMP_DIR = path.join(desktopRoot, '.build-stamps');

/** 仓库级输入（`SHARED_BUILD_PATHSPECS`）之外，桌面打包脚本自身也是输入。 */
const DESKTOP_PATHSPECS = Object.freeze([
  'packages/topos-desktop/package.json',
  'packages/topos-desktop/scripts',
]);

/** `--rebuild` 或 `TOPOS_REBUILD=1`：不看戳，照建不误。 */
export function rebuildRequested(argv = process.argv.slice(2), env = process.env) {
  return argv.includes('--rebuild') || env.TOPOS_REBUILD === '1';
}

/** 不带缓存：照原样每步都建。用例与需要无条件构建的调用方用它。 */
export const passthroughCache = Object.freeze({
  async step(spec) {
    await spec.build();
    return { reused: false, input: undefined, output: undefined };
  },
});

export function createBuildCache({ force = false, stampDir = STAMP_DIR, log } = {}) {
  return {
    step: (spec) =>
      cachedStep({ ...spec, stampFile: path.join(stampDir, `${spec.key}.json`), force, log }),
  };
}

/** 第一步：`pnpm --filter <根>...` 那一次递归构建。依赖与根一起建，依赖产物不算输入。 */
export function runtimeStep(build, root = repoRoot, roots = DESKTOP_RUNTIME_PACKAGES) {
  return {
    key: 'runtime-packages',
    name: '运行时包闭包',
    build,
    inputs: () => workspaceBuildInputs(root, roots, DESKTOP_PATHSPECS, { dependencyDists: false }),
    outputs: () => closureDists(root, roots),
  };
}

/**
 * 第二步：`@topos/app` 的生产构建。它只建自己，读的是依赖的 `dist`——所以依赖的产物
 * 也算输入；依赖的源码一并算上，防的是 `exports` 指向 `dist` 之外的文件。
 */
export function appStep(build, root = repoRoot) {
  return {
    key: 'app',
    name: '界面产物',
    build,
    inputs: () => workspaceBuildInputs(root, ['@topos/app'], DESKTOP_PATHSPECS),
    outputs: () => [path.join(root, 'packages', 'topos-app', 'dist')],
  };
}

/**
 * 第三步：铺 sidecar、插件目录与 Node 本体。输入是上一步的源码摘要与**产物摘要**、
 * 目标三元组、要装进去的那份 Node（按字节）与它的版本，以及依赖安装状态。
 * 上一步摘要未知（没写戳）时直接抛，于是这一步必然重铺。
 */
export function bundleStep(triple, runtime, build, root = repoRoot) {
  return {
    key: 'sidecar-bundle',
    name: `铺 sidecar（${triple}）`,
    build,
    inputs: async () => {
      if (runtime.input === undefined || runtime.output === undefined) {
        throw new Error('上游构建的摘要未知');
      }
      const source = nodeBinarySource();
      return hashValues({
        runtimeInput: runtime.input,
        runtimeOutput: runtime.output,
        triple,
        node: await hashOutputs([path.resolve(source)]),
        nodeVersion: nodeVersionForStamp(source),
        installState: await installStateDigest(root),
      });
    },
    outputs: () => [
      SIDECAR_DIR,
      PLUGIN_CATALOG_DIR,
      path.join(BINARIES_DIR, sidecarBinaryName(triple)),
    ],
  };
}

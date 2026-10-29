/**
 * `tauri build` 的前置：**把要装进包里的东西全部准备好**。
 *
 * 四样，缺一样都是"能打出包、装上去用不了"：
 *
 *  1. 界面产物（`@topos/app` 的 `dist`）——`frontendDist` 指着它；
 *  2. sidecar 的包树与 Node 本体（`build-sidecar.mjs`）——`externalBin` 与
 *     `resources` 指着它们，而 Tauri 找不到时**不报错，只是不打进去**；
 *  3. 独立插件目录——发行策略选中的插件字节不在 sidecar 的依赖闭包里；
 *  4. host、core 与插件运行时的 `dist`——上两步要拷的就是它们。
 *
 * 写成一个脚本而不是一串 `&&`：`beforeBuildCommand` 是一条字符串，串起来之后
 * 哪一步失败了只能从一堆输出里猜；而这里每一步都有名字。
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildSidecar, DESKTOP_RUNTIME_PACKAGES, hostTriple, repoRoot } from './build-sidecar.mjs';
import {
  appStep,
  bundleStep,
  createBuildCache,
  passthroughCache,
  rebuildRequested,
  runtimeStep,
} from './incremental-build.mjs';

/** 一步。失败即整条中止——半个包比没有包更糟，它看起来是成功的。 */
export function step(name, command, args, cwd = repoRoot) {
  process.stdout.write(`[prepare-bundle] ${name}\n`);
  const done = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (done.status !== 0) {
    throw new Error(`${name} 失败（退出码 ${String(done.status ?? 'null')}）`);
  }
}

/**
 * 运行时闭包的那一次 pnpm 构建参数。**打包与 dev 共用这一份**：dev 曾经少写 `...`，
 * 只建清单里的根，`@topos/ui` 一类被插件依赖、却不在清单里的工作区包于是留着旧 `dist`。
 */
export function runtimeBuildArgs() {
  const filters = DESKTOP_RUNTIME_PACKAGES.flatMap((name) => ['--filter', `${name}...`]);
  return ['--recursive', ...filters, 'run', 'build'];
}

/**
 * 构建要进包的每一份产物。
 *
 * **要构建谁不在这里列**，而是读 `DESKTOP_RUNTIME_PACKAGES`——它合并 sidecar
 * 依赖闭包与桌面发行策略选中的插件。此前这里手写了三行，而 `@topos/doctor` 只加进
 * 了铺包那一侧：
 * 于是包里装的是上一次手工构建留下的旧 `dist`，**且不报错**（铺包只检查 `dist`
 * 存不存在，不看新不新）。
 *
 * `@topos/app` 单独一行：它不进 sidecar，是 `frontendDist` 指着的那份界面产物——
 * 两种角色，不该混进同一份清单。
 *
 * `run` 可注入是为了让「清单里每一个都构建了」这条**测得到**：真去跑一遍 pnpm
 * 要几分钟，而这条断言要守的是清单有没有漏，不是构建本身成不成。
 */
export async function prepareBundle(
  triple = process.env.TOPOS_TARGET_TRIPLE ?? hostTriple(),
  run = step,
  cache = passthroughCache,
) {
  /*
   * 必须由 pnpm 按 workspace 依赖拓扑统一调度，不能按铺包清单的排列逐个构建。
   * 铺包顺序本来没有语义；若碰巧把 host 排在插件前面，全新克隆里没有旧 dist
   * 可借用，host 的 tsc 会直接找不到那些插件。一次递归构建既保留同一份清单，
   * 也让 pnpm 保证 core → 插件 → host 的真实依赖顺序。每个根的 `...`
   * 同时选入其工作区依赖；catalog 插件的共享库不一定在宿主依赖闭包里。
   */
  const runtime = await cache.step(
    runtimeStep(() => run('构建 sidecar 包树', 'pnpm', runtimeBuildArgs())),
  );
  await cache.step(
    appStep(() => run('构建 @topos/app', 'pnpm', ['--filter', '@topos/app', 'build'])),
  );
  return { triple, runtime };
}

const launched =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (launched) {
  /*
   * 三步都按输入内容哈希复用（判据见 `incremental-build.mjs`）。输入没变时跳过构建与铺包；
   * `--rebuild` 或 `TOPOS_REBUILD=1` 无条件全量。发版流水线不设它：那里每次都是干净检出，并在构建前断言没有戳（`desktop-release.yml`「确认没有增量构建戳」）。
   */
  const cache = createBuildCache({ force: rebuildRequested() });
  const { triple, runtime } = await prepareBundle(undefined, step, cache);
  await cache.step(
    bundleStep(triple, runtime, async () => {
      process.stdout.write(`[prepare-bundle] 铺 sidecar（${triple}）\n`);
      await buildSidecar(triple);
    }),
  );
  process.stdout.write(`[prepare-bundle] 就绪（${triple}）\n`);
}

/**
 * `tauri build` 的前置：**把要装进包里的东西全部准备好**。
 *
 * 三样，缺一样都是"能打出包、装上去用不了"：
 *
 *  1. 界面产物（`@topos/app` 的 `dist`）——`frontendDist` 指着它；
 *  2. sidecar 的包树与 Node 本体（`build-sidecar.mjs`）——`externalBin` 与
 *     `resources` 指着它们，而 Tauri 找不到时**不报错，只是不打进去**；
 *  3. host 与 core 的 `dist`——上一步要拷的就是它们。
 *
 * 写成一个脚本而不是一串 `&&`：`beforeBuildCommand` 是一条字符串，串起来之后
 * 哪一步失败了只能从一堆输出里猜；而这里每一步都有名字。
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildSidecar, hostTriple, repoRoot } from './build-sidecar.mjs';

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

export function prepareBundle(triple = process.env.TOPOS_TARGET_TRIPLE ?? hostTriple()) {
  step('构建 @topos/core', 'pnpm', ['--filter', '@topos/core', 'build']);
  step('构建 @topos/host', 'pnpm', ['--filter', '@topos/host', 'build']);
  step('构建 @topos/app', 'pnpm', ['--filter', '@topos/app', 'build']);
  return triple;
}

const launched =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (launched) {
  const triple = prepareBundle();
  process.stdout.write(`[prepare-bundle] 铺 sidecar（${triple}）\n`);
  const made = await buildSidecar(triple);
  process.stdout.write(`[prepare-bundle] 就绪：${made.binary}\n`);
}

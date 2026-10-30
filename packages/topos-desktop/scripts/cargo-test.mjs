/**
 * 桌面壳的 `cargo test`，编译目录放在**所有 worktree 共享**的位置。
 *
 * 本仓每项任务一个独占 worktree，而 `src-tauri/target` 在 worktree 里：每个新 worktree
 * 跑一次推送门禁，就要把整套 Tauri 依赖冷编一遍（现存 worktree 每个 target 3–13 GB）。
 * 这里把 `CARGO_TARGET_DIR` 指到 `<git-common-dir>/topos-cache/cargo-target/desktop-test`，
 * 与 Windows 免安装版（`portable-cache.mjs` 的 `sharedPortableCacheRoot`）同一个根。
 *
 * ## 为什么只有 `cargo test` 共享，`tauri dev` 与 `tauri build` 不共享
 *
 * `tauri-build` 的构建脚本把 `resources`（`sidecar/`、`plugin-catalog/`）与 `externalBin`
 * 拷进 `<target>/<profile>/`，而开发版的壳按资源目录——也就是 `target/debug/`——去找
 * `sidecar/bin/topos-host.mjs`（`src-tauri/src/lib.rs` 的 `bundled_host_entry`）。共享之后，
 * A 树的 `tauri dev` 会安静地跑起 B 树铺进去的 sidecar：正是本仓反复禁止的那一类故障。
 * 发版构建同理：`target/<triple>/release/bundle/` 是公共出口，两棵树并发打包会互相覆盖。
 * 单元测试不读这些资源，所以只有它可以安全共享。
 *
 * 调用方已经设了 `CARGO_TARGET_DIR` 时尊重它；不在 git 仓库里（例如源码包）时退回
 * cargo 的缺省目录。cargo 自己对编译目录加锁，多棵树并发只会排队，不会互相写坏。
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 共享编译目录；求不出 git common dir 时返回 `undefined`。
 *
 * @param {string} [cwd]
 * @param {(command: string, args: string[], options: object) => { status: number | null, stdout: unknown }} [run]
 */
export function sharedCargoTestTarget(cwd = desktopRoot, run = spawnSync) {
  const done = run('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd,
    encoding: 'utf8',
  });
  const common = done.status === 0 ? String(done.stdout).trim() : '';
  return common === ''
    ? undefined
    : path.join(common, 'topos-cache', 'cargo-target', 'desktop-test');
}

/**
 * 交给 cargo 的环境：显式设置优先，其次共享目录，都没有就原样。
 *
 * @param {NodeJS.ProcessEnv} env
 * @param {string | undefined} shared
 */
export function cargoTestEnvironment(env, shared) {
  if (env.CARGO_TARGET_DIR !== undefined && env.CARGO_TARGET_DIR.trim() !== '') {
    return env;
  }
  return shared === undefined ? env : { ...env, CARGO_TARGET_DIR: shared };
}

const launched =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (launched) {
  const env = cargoTestEnvironment(process.env, sharedCargoTestTarget());
  if (env.CARGO_TARGET_DIR !== undefined) {
    process.stdout.write(`[cargo-test] 编译目录：${env.CARGO_TARGET_DIR}\n`);
  }
  const done = spawnSync(
    'cargo',
    ['test', '--manifest-path', 'src-tauri/Cargo.toml', '--quiet', ...process.argv.slice(2)],
    { cwd: desktopRoot, stdio: 'inherit', env, shell: process.platform === 'win32' },
  );
  process.exit(done.status ?? 1);
}

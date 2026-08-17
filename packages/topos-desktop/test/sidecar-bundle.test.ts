/**
 * **打得出包 ≠ 装上去能用。**
 *
 * `spawn_host` 曾经是 `Command::new("topos-host")`——从 PATH 找。开发机上 pnpm
 * 把 workspace 的 bin 链进了 PATH，`tauri dev` 一切正常；而打出来的 `.app` 里
 * 既没有这个可执行文件也没有 Node。装到别人机器上，窗口起得来，界面永远停在
 * "连接中"，**没有任何一处报错**。这一档专门盯住那条线：包里到底有没有 sidecar。
 *
 * 四条判据，每一条都对应一种"安静地打出一个坏包"的方式：
 *
 *  1. `tauri.conf.json` 真的声明了 `externalBin` 与 `resources`——不声明，
 *     Tauri 不报错，只是什么都不打进去；
 *  2. 文件名带对了目标三元组——`externalBin` 找的是 `<name>-<triple>`，
 *     名字对不上同样是安静地不打进去；
 *  3. Rust 侧真的去用包里那一份，而不是只认 PATH；
 *  4. 铺出来的包树里 `prompts/` 与 `assets/` 与 `dist/` **同级**——
 *     `@topos/core` 那两个常量回推的就是这一层，铺错一级，提示词整份装配不出来。
 */
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { hostTriple, sidecarBinaryName, stageSidecar } from '../scripts/build-sidecar.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = readFileSync(path.join(root, 'src-tauri/src/lib.rs'), 'utf8');
const conf = JSON.parse(readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')) as {
  build: { beforeBuildCommand: string; frontendDist: string };
  bundle: { externalBin?: readonly string[]; resources?: readonly string[] };
};

describe('sidecar 真的进了包', () => {
  it('外部可执行文件与资源都在 tauri 配置里声明过', () => {
    expect(conf.bundle.externalBin).toEqual(['binaries/topos-host']);
    // 资源保留层级：`@topos/core` 的 prompts/assets 靠相对层级定位。
    expect(conf.bundle.resources).toEqual(['sidecar/**/*']);
  });

  it('构建前置会去铺 sidecar，而不只是构建界面', () => {
    expect(conf.build.beforeBuildCommand).toContain('prepare-bundle');
  });

  /**
   * **界面产物的路径相对 `src-tauri/` 解析，不是相对包根。**
   *
   * 写成 `../topos-app/dist` 指向的是 `topos-desktop/topos-app/dist`——一个从来
   * 不存在的目录。这条错了三个月没人发现，因为它只在 `tauri build` 时才炸，
   * 而 `tauri dev` 走的是 `devUrl`（tasks.md 里「本机跑通」那一条至今没勾）。
   */
  it('界面产物的相对路径从 src-tauri 数得对', () => {
    const resolved = path.resolve(root, 'src-tauri', conf.build.frontendDist);

    expect(resolved).toBe(path.resolve(root, '..', 'topos-app', 'dist'));
  });

  it('文件名带目标三元组，Windows 带 .exe', () => {
    expect(sidecarBinaryName('aarch64-apple-darwin')).toBe('topos-host-aarch64-apple-darwin');
    expect(sidecarBinaryName('x86_64-pc-windows-msvc')).toBe(
      'topos-host-x86_64-pc-windows-msvc.exe',
    );
  });

  it('三元组按平台×架构推，四个切包各对得上一个', () => {
    expect([
      hostTriple('darwin', 'arm64'),
      hostTriple('darwin', 'x64'),
      hostTriple('win32', 'x64'),
      hostTriple('linux', 'x64'),
    ]).toEqual([
      'aarch64-apple-darwin',
      'x86_64-apple-darwin',
      'x86_64-pc-windows-msvc',
      'x86_64-unknown-linux-gnu',
    ]);
  });

  /**
   * **关窗口必须真的退出进程。**
   *
   * macOS 默认窗口销毁而进程留着，而关窗口时 `kill_sidecar` 已经把 `stopping`
   * 置上、守护线程收工——留下的是一个没有窗口、没有 sidecar、也没人再去起它的
   * 僵尸进程。用户再点一次图标，macOS 按包标识**激活这个空进程**而不是起新的，
   * 界面上就是一句怎么点都不会好的「未连接」。
   */
  it('关窗口就退出——不许留下一个没有 sidecar 的僵尸进程', () => {
    const closeHandler = lib.slice(lib.indexOf('CloseRequested'));
    expect(closeHandler.includes('kill_sidecar')).toBe(true);
    expect(closeHandler.includes('exit(0)')).toBe(true);
  });

  /**
   * **守护线程必须在跑**：spawn 一次就撒手的话，sidecar 崩掉之后界面永远停在
   * 「未连接」，而崩溃现场一个字节都没留下。
   */
  it('sidecar 有人守着，崩了会重启并留痕', () => {
    expect(lib.includes('fn supervise')).toBe(true);
    expect(lib.includes('app_log_dir')).toBe(true);
    expect(lib.includes('RESTART_BACKOFF_MS')).toBe(true);
  });

  /**
   * **壳必须把自己的 pid 传下去。**
   *
   * 不传的话，壳被 `SIGKILL`／崩掉时 sidecar 成孤儿：仍然听着端口、握着会话锁，
   * 而那些锁的 pid 是**活的**——下一个实例的存活性判定救不了它，用户看到的是
   * 「会话 X 不存在」。实测：`pkill` 掉壳之后 sidecar 活得好好的。
   */
  it('起 sidecar 时把壳自己的 pid 传下去', () => {
    expect(lib.includes('--parent-pid')).toBe(true);
    expect(lib.includes('std::process::id()')).toBe(true);
  });

  it('壳优先用包里那一份 Node，PATH 只是开发期兜底', () => {
    // 判据是"有没有去找包里那一份"，不是"字符串长什么样"。
    expect(lib.includes('bundled_node')).toBe(true);
    expect(lib.includes('BaseDirectory::Resource')).toBe(true);
    expect(lib.includes('sidecar/bin/topos-host.mjs')).toBe(true);
  });
});

/**
 * 铺出来的树本身。**真的铺一遍再看**——只断言脚本里写了几行 `cp`，
 * 改坏一个相对路径照样绿。
 *
 * 铺到**临时目录**，绝不碰 `src-tauri/sidecar`：那是打包产物的落点，而
 * `stageSidecar` 头一件事就是 `rm -rf`。用例往那儿铺，等于谁先跑谁把对方的
 * 构建铲了——实测撞到过：构建与本文件同时跑，两边一起以 `ENOTEMPTY` 收场。
 *
 * 铺一次，两条用例共用：这一步要拷 20 MB，一条一次纯属浪费。
 */
describe('铺出来的包树', () => {
  let staged = '';

  beforeAll(async () => {
    staged = await mkdtemp(path.join(tmpdir(), 'topos-sidecar-'));
    await stageSidecar(staged);
  }, 120_000);

  afterAll(async () => {
    await rm(staged, { recursive: true, force: true });
  });

  it('prompts 与 assets 和 dist 同级，入口与依赖都在', () => {
    const core = path.join(staged, 'node_modules', '@topos', 'core');

    expect([
      existsSync(path.join(staged, 'bin', 'topos-host.mjs')),
      existsSync(path.join(staged, 'dist', 'main.js')),
      existsSync(path.join(core, 'dist', 'composition', 'prompts.js')),
      // 这两条是那个"不报错的坏包"的判据：少了它们要到运行时才发现。
      existsSync(path.join(core, 'prompts')),
      existsSync(path.join(core, 'assets', 'skills')),
      existsSync(path.join(staged, 'node_modules', 'openai')),
    ]).toEqual([true, true, true, true, true, true]);
  });

  it('拷过来的是实文件，不是指向 pnpm 虚拟仓库的软链', () => {
    // 照搬软链等于打了一个只在这台机器上成立的包：换台机器就是断链。
    expect([
      lstatSync(path.join(staged, 'node_modules', '@topos', 'core')).isSymbolicLink(),
      lstatSync(path.join(staged, 'node_modules', 'openai')).isSymbolicLink(),
    ]).toEqual([false, false]);
  });
});

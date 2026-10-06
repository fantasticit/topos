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
import { execFile, spawn } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  buildSidecar,
  DESKTOP_CATALOG_PACKAGES,
  DESKTOP_RUNTIME_PACKAGES,
  hostTriple,
  koffiNativePackage,
  nodeBinarySource,
  nodeVersionForStamp,
  PLUGIN_CATALOG_DIR,
  requireWindowsAclPackage,
  sidecarBinaryName,
  stageNodeBinary,
  stageSidecar,
  stageWindowsLauncher,
  SIDECAR_PACKAGES,
} from '../scripts/build-sidecar.mjs';
import { prepareBundle } from '../scripts/prepare-bundle.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const conf = JSON.parse(readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')) as {
  build: { beforeBuildCommand: string; frontendDist: string };
  bundle: { externalBin?: readonly string[]; resources?: readonly string[] };
};

/**
 * **壳去找后台服务入口的那条路径，从 `lib.rs` 里抠出来，不在这里再写一遍。**
 *
 * 这条路径是两侧的接头：打包脚本按它铺，`bundled_host_entry` 按它找。抄一份到用例里，
 * 用例守的就变成"抄的那份和铺的那份对得上"——而壳改了路径之后它照样绿，
 * 现象是按需拉起退到 PATH 上的 `topos-host`，**而用户机器上多半没有它**。
 */
function bundledHostEntry(): string {
  const source = readFileSync(path.join(root, 'src-tauri', 'src', 'lib.rs'), 'utf8');
  const found = /fn bundled_host_entry[\s\S]*?"(sidecar\/[^"]+)"/u.exec(source);
  const literal = found?.[1];
  if (literal === undefined) {
    throw new Error('lib.rs 的 bundled_host_entry 里找不到那条资源路径——两侧的接头对不上了');
  }
  return literal;
}

/** 用包内真实端口算法选择测试数据根，不改变产线的单实例互斥规则。 */
async function availableDaemonHome(staged: string): Promise<string> {
  const { singleInstancePort } = await import(
    pathToFileURL(path.join(staged, 'dist/single-instance.js')).href
  );
  for (let attempt = 0; attempt < 12; attempt++) {
    const home = await mkdtemp(path.join(tmpdir(), 'topos-daemon-home-'));
    const free = await new Promise<boolean>((resolve) => {
      const probe = createServer();
      probe.once('error', () => resolve(false));
      probe.listen(singleInstancePort(home), '127.0.0.1', () => probe.close(() => resolve(true)));
    });
    if (free) {
      return home;
    }
    await rm(home, { recursive: true, force: true });
  }
  throw new Error('测试数据根的单实例端口连续不可用。');
}

/** 轮询 tick。**每一次都重新判条件**，成立即返回——不是"睡 N 毫秒然后直接断言"。 */
const POLL_TICK_MS = 50;

/** 轮询直到条件成立。**返回成立与否**，不抛——调用方常常要断言的正是"到点了还不成立"。 */
async function pollUntil(
  ready: () => boolean | Promise<boolean>,
  timeoutMs = 30_000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await ready()) {
      return true;
    }
    if (Date.now() >= deadline) {
      return false;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, POLL_TICK_MS);
    });
  }
}

async function readJsonOrUndefined(file: string): Promise<Record<string, unknown> | undefined> {
  try {
    const value: unknown = JSON.parse(await readFile(file, 'utf8'));
    return typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 轮询等一份 JSON 记录满足条件。
 *
 * 等不到就把子进程的标准错误一起抛出来：**那是唯一的线索**。少了它，这一条失败时
 * 只说"等不到 daemon.json"，而真实原因（少铺了哪个包、哪一句 `ERR_MODULE_NOT_FOUND`）
 * 全在那几行里。
 */
async function pollForJson(
  file: string,
  ready: (record: Record<string, unknown>) => boolean,
  noise: () => string,
  timeoutMs = 120_000,
): Promise<Record<string, unknown>> {
  let last: Record<string, unknown> | undefined;
  const settled = await pollUntil(async () => {
    last = await readJsonOrUndefined(file);
    return last !== undefined && ready(last);
  }, timeoutMs);
  if (!settled || last === undefined) {
    throw new Error(`等不到 ${file} 变成期望的样子；后台服务的标准错误：\n${noise()}`);
  }
  return last;
}

describe('sidecar 真的进了包', () => {
  it('外部可执行文件与资源都在 tauri 配置里声明过', () => {
    expect(conf.bundle.externalBin).toEqual(['binaries/topos-host']);
    // 资源保留层级：`@topos/core` 的 prompts/assets 靠相对层级定位。
    expect(conf.bundle.resources).toEqual(['sidecar/**/*', 'plugin-catalog/**/*']);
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

  it('Windows 目标缺少 ACL 包时拒绝出包，非 Windows 目标才允许省略', () => {
    expect(() => requireWindowsAclPackage('x86_64-pc-windows-msvc', undefined)).toThrow(
      /dsh-sandbox-windows-acl/u,
    );
    expect(requireWindowsAclPackage('aarch64-apple-darwin', undefined)).toBeUndefined();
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

  // 清理完整依赖树的实测耗时接近 10 秒；与铺包使用相同的有限 I/O 预算。
  afterAll(async () => {
    await rm(staged, { recursive: true, force: true });
  }, 120_000);

  it('铺包后的外部 Agent 监督器能加载原生依赖并运行受管进程', async () => {
    const entry = pathToFileURL(
      path.join(staged, 'node_modules/@topos/plugin-external-agent/dist/node/index.js'),
    ).href;
    const script = `
      const { createNodeProcessSupervisor } = await import(${JSON.stringify(entry)});
      const supervisor = createNodeProcessSupervisor();
      try {
        const child = await supervisor.launch({ command: process.execPath,
          args: ['-e', 'process.stdout.write("PACKAGED_EXTERNAL_AGENT")'],
          cwd: process.cwd(), env: process.env, stdout: bytes => process.stdout.write(bytes),
          stderr: bytes => process.stderr.write(bytes) });
        child.end();
        const exit = await child.exited;
        if (exit.code !== 0) throw new Error(JSON.stringify(exit));
      } finally { await supervisor.dispose(); }
    `;
    const result = await promisify(execFile)(
      process.execPath,
      ['--input-type=module', '-e', script],
      {
        cwd: staged,
        windowsHide: true,
        timeout: 15000,
      },
    );
    expect(result.stdout).toBe('PACKAGED_EXTERNAL_AGENT');
  });

  /**
   * **宿主自己的人格节也要进包。**
   *
   * 它与 core 的 `prompts/` 是同一种东西：`package.json` 的 `files` 里写着，但**铺
   * sidecar 的时候没拷**——源码里那句预言成真了：模型又开始自称"AI 助手"。**不报错。**
   *
   * 插件资产由下面那条「宿主的每一个 workspace 依赖都得铺」的用例守着；判据从
   * 写死的路径换成一条从依赖表推出来的规则。
   */
  it('后台服务不携带浏览器依赖，文件数和体积保持在分发预算内', () => {
    for (const name of ['antd', 'streamdown', '@phosphor-icons/react']) {
      expect(existsSync(path.join(staged, 'node_modules', name))).toBe(false);
    }
    const files = readdirSync(staged, { recursive: true, withFileTypes: true }).filter((entry) =>
      entry.isFile(),
    );
    const bytes = files.reduce(
      (total, entry) => total + statSync(path.join(entry.parentPath, entry.name)).size,
      0,
    );
    expect(files.length).toBeLessThan(30_000);
    expect(bytes).toBeLessThan(300 * 1024 * 1024);
  });

  it('宿主自带的人格节铺进去了', () => {
    expect(existsSync(path.join(staged, 'prompts', '05-persona.md'))).toBe(true);
  });

  it('声明不携带 sidecar 资产的发行插件只进独立 catalog', () => {
    const catalog = JSON.parse(
      readFileSync(path.join(PLUGIN_CATALOG_DIR, 'plugin-catalog.json'), 'utf8'),
    ) as {
      entries: readonly {
        manifest: { id: string };
        packageRoot: string;
      }[];
    };
    const packages = catalog.entries.flatMap((entry) => {
      const manifest = JSON.parse(
        readFileSync(path.join(PLUGIN_CATALOG_DIR, entry.packageRoot, 'package.json'), 'utf8'),
      ) as { name?: string; topos?: { sidecarAssets?: boolean } };
      return manifest.topos?.sidecarAssets === false && manifest.name === entry.manifest.id
        ? [entry.manifest.id]
        : [];
    });

    expect(packages.length).toBeGreaterThan(0);
    const sidecarPackages = SIDECAR_PACKAGES.map((entry) => entry.name);
    for (const packageName of packages) {
      expect(DESKTOP_CATALOG_PACKAGES).toContain(packageName);
      expect(sidecarPackages).not.toContain(packageName);
      expect(existsSync(path.join(staged, 'node_modules', ...packageName.split('/')))).toBe(false);
    }
  });

  /**
   * **`@topos/doctor` 的两个子路径都要在包里。**
   *
   * 它有裸包名（判断与措辞，webview 也用得上）与 `/node`（真探测）两条入口，各自由
   * `package.json` 的 `exports` 指到 `dist/` 里的不同文件。少了 `package.json`，
   * Node 连 `exports` 都读不到；少了 `dist/node/`，`@topos/doctor/node` 以
   * `ERR_PACKAGE_PATH_NOT_EXPORTED` 被拒——**两种情况下现象都只是"诊断页一片空白"**。
   *
   * 判据落在**那两个入口文件真的在**，不是"目录存在"：目录在而入口不在，
   * 表现与什么都没铺一模一样（koffi 那次就是这个形态）。
   */
  it('环境自检包的两个子路径入口都铺进去了', () => {
    const doctor = path.join(staged, 'node_modules', '@topos', 'doctor');

    expect([
      existsSync(path.join(doctor, 'package.json')),
      existsSync(path.join(doctor, 'dist', 'index.js')),
      existsSync(path.join(doctor, 'dist', 'node', 'index.js')),
    ]).toEqual([true, true, true]);
  });

  it('内核运行入口、提示词与外部依赖都在', () => {
    const core = path.join(staged, 'node_modules', '@topos', 'core');

    expect([
      existsSync(path.join(staged, 'bin', 'topos-host.mjs')),
      existsSync(path.join(staged, 'dist', 'main.js')),
      existsSync(path.join(core, 'dist', 'composition', 'prompts.js')),
      // 这两条是那个"不报错的坏包"的判据：少了它们要到运行时才发现。
      existsSync(path.join(core, 'prompts')),
      existsSync(createRequire(path.join(core, 'package.json')).resolve('openai')),
    ]).toEqual([true, true, true, true, true]);
  });

  it('发行插件的外部运行时依赖按真实依赖树铺入 catalog', () => {
    const catalog = JSON.parse(
      readFileSync(path.join(PLUGIN_CATALOG_DIR, 'plugin-catalog.json'), 'utf8'),
    ) as {
      entries: readonly {
        manifest: { id: string };
        packageRoot: string;
      }[];
    };
    const selected = new Set(DESKTOP_CATALOG_PACKAGES);
    const consumers = catalog.entries.flatMap((entry) => {
      if (!selected.has(entry.manifest.id)) {
        return [];
      }
      const manifestFile = path.join(PLUGIN_CATALOG_DIR, entry.packageRoot, 'package.json');
      const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as {
        dependencies?: Readonly<Record<string, string>>;
      };
      return Object.hasOwn(manifest.dependencies ?? {}, 'proper-lockfile') ? [manifestFile] : [];
    });
    expect(consumers.length).toBeGreaterThan(0);

    for (const manifestFile of consumers) {
      const consumer = createRequire(manifestFile);
      const lock = consumer.resolve('proper-lockfile');
      const dependencies = createRequire(lock);
      expect(typeof dependencies('graceful-fs').readFile).toBe('function');
      expect(typeof dependencies('retry').operation).toBe('function');
      expect(dependencies('signal-exit')).toBeDefined();
      expect(typeof consumer('proper-lockfile').lock).toBe('function');
    }
  });

  it('发行策略选择的每个插件入口都能从独立 catalog 解析运行时依赖', async () => {
    const catalog = JSON.parse(
      readFileSync(path.join(PLUGIN_CATALOG_DIR, 'plugin-catalog.json'), 'utf8'),
    ) as {
      entries: readonly {
        manifest: { runtime: { entry: string } };
        packageRoot: string;
      }[];
    };
    const entries = catalog.entries.map((entry) =>
      path.join(PLUGIN_CATALOG_DIR, entry.packageRoot, entry.manifest.runtime.entry),
    );

    expect(entries.length).toBe(DESKTOP_CATALOG_PACKAGES.length);
    await expect(
      Promise.all(entries.map((entry) => import(pathToFileURL(entry).href))),
    ).resolves.toHaveLength(entries.length);
  });

  /**
   * **Windows 受限令牌启动器必须在包里**（`topos-windows-runnable` D-W6）。
   *
   * 少了它，Windows 上第一次调命令工具就是 `SANDBOX_UNAVAILABLE` → `never-ran`
   * → 终止整轮；而在 macOS 上打包、在 macOS 上测试的人一辈子看不到这个后果。
   * 判据落在**解析得到那个 runner** 上，不是"目录存在"——目录在而入口不在，
   * 表现是同一种失败。
   */
  it('非 Windows sidecar 不携带 Windows ACL 启动器', () => {
    const acl = path.join(staged, 'node_modules', '@deepseek-ai', 'dsh-sandbox-windows-acl');

    expect([
      existsSync(
        path.join(staged, 'node_modules', '@topos', 'core', 'assets', 'windows-acl-runner.mjs'),
      ),
      existsSync(path.join(acl, 'lib', 'runner.js')),
      existsSync(path.join(staged, 'node_modules', 'koffi', 'index.cjs')),
    ]).toEqual([true, false, true]);
  });

  /**
   * **koffi 的 `.node` 在另一个包里。**
   *
   * koffi 3.x 自己只有加载器，真正 dlopen 的那个二进制住在
   * `@koromix/koffi-<平台>-<架构>`（它的 optionalDependencies），加载时按
   * `<koffi>/../../@koromix/koffi-<平台>-<架构>` 去找。只铺 koffi 本体，
   * 装出来的包里就是一个**加载不了的加载器**。
   *
   * 后果与少了 runner 完全不同、也更难查：`supports()` 看到 runner 在、node 在，
   * 判沙箱可用；然后每一条命令在 `require('koffi')` 处炸，退出码 1、没有
   * `windows-acl-run: ` 前缀，于是归因成"你的命令失败了"——真相是沙箱压根没起来
   * （`exec/backends/windows-acl.ts` 里 `supports()` 那段注释讲的就是这种误判）。
   * 实测原话：「powershell 工具当前因 native module 缺失无法执行」。
   *
   * 判据落在**那个 `.node` 文件真的在**，不是"目录存在"：目录在而二进制不在，
   * 表现与什么都没铺一模一样。
   */
  it('koffi 的原生二进制也铺进去了，不只是那个加载器', () => {
    const native = path.join(
      staged,
      'node_modules',
      ...koffiNativePackage(hostTriple()).split('/'),
    );

    expect(existsSync(native)).toBe(true);
    expect(
      readdirSync(native, { recursive: true }).some(
        (entry) => typeof entry === 'string' && entry.endsWith('.node'),
      ),
    ).toBe(true);
  });

  /**
   * **铺哪一份原生二进制，由目标三元组决定，不由这台机器决定。**
   *
   * 在 macOS 上打 Windows 包而铺了 darwin 的 `.node`，与什么都没铺是同一种失败，
   * 且同样不报错——这与 `stageNodeBinary` 交叉打包那条是同一个坑。
   */
  it('原生包按目标三元组选，不按本机', () => {
    expect([
      koffiNativePackage('x86_64-pc-windows-msvc'),
      koffiNativePackage('aarch64-pc-windows-msvc'),
      koffiNativePackage('aarch64-apple-darwin'),
      koffiNativePackage('x86_64-unknown-linux-gnu'),
    ]).toEqual([
      '@koromix/koffi-win32-x64',
      '@koromix/koffi-win32-arm64',
      '@koromix/koffi-darwin-arm64',
      '@koromix/koffi-linux-x64',
    ]);
  });

  /**
   * **壳按需拉起的就是后台服务本身，那个入口得在包里。**
   *
   * 壳不再 spawn 自己的 sidecar，改为读 `daemon.json`、
   * 找不到就把后台服务拉起来一次（`daemon.rs` 的 `launch_daemon` / `launcher_of`）。
   * 包里没有这个文件时 `launcher_of` 退到 PATH 上的 `topos-host`——**用户机器上多半
   * 没有它**，后果是每一个还没注册开机自启的用户（含所有人的第一次启动）都撞上
   * 「应用无法启动后台服务」：**装上去就用不了**。
   *
   * 判据取**壳自己写的那条路径**（从 `lib.rs` 抠出来），不是在这里另抄一份。
   */
  it('壳去找的那个后台服务入口，真的在铺出来的树里', () => {
    const relative = bundledHostEntry().slice('sidecar/'.length);

    expect(existsSync(path.join(staged, ...relative.split('/')))).toBe(true);
  });

  /**
   * **壳执行的是后台服务，不是命令行。**
   *
   * 这条路径曾经指向 `node_modules/@topos/cli/bin/topos.mjs`，走 `topos daemon start`。
   * 那是错的，而且错得很难查：命令行那套后台服务**根本不启动宿主**——拉起来的进程
   * 没有控制面、没有自动化存储、没有调度器，写的是 `<home>/daemon/instance.json`，
   * 而壳读的 `daemon.json` 压根不会出现。现象是壳成功 spawn、子进程打印「已启动」、
   * 然后壳轮询 30 秒超时。
   */
  it('壳去执行的那条路径不指向命令行', () => {
    const entry = bundledHostEntry();

    expect(entry.endsWith('/topos-host.mjs')).toBe(true);
    expect(entry).not.toContain('@topos/cli');
  });

  /**
   * **命令行不进包，连同它那一支第三方依赖。**
   *
   * 它进包是为了让壳去执行 `topos daemon start`；壳直接执行后台服务之后，那条理由
   * 整个没有了，而它带来的代价是实打实的：`ink` → react / react-reconciler /
   * es-toolkit / yoga-layout…… 一支 38 个包、约 24 MB，一个字节都买不到东西。
   */
  it('命令行与它那一支第三方依赖都不在包里', () => {
    expect(SIDECAR_PACKAGES.map((one) => one.name)).not.toContain('@topos/cli');
    expect([
      existsSync(path.join(staged, 'node_modules', '@topos', 'cli')),
      existsSync(path.join(staged, 'node_modules', 'react')),
      existsSync(path.join(staged, 'node_modules', 'ink')),
    ]).toEqual([false, false, false]);
  });

  /**
   * **这一条是这次交付的判据，它不断言任何清单。**
   *
   * 「清单里有那个名字」≠「包里有那个东西」≠「那个东西跑得起来」，而这一整轮事故
   * 的病根就是这三件事被当成了一件。所以它**真的把铺出来的那棵树里的后台服务拉起来**，
   * 真的等它写下 `daemon.json`，真的拿那份一次性引导凭据兑一次 `/bootstrap`，
   * 最后经平台支持的正常关停通道停掉它、看它有没有把记录带走。
   *
   * 一次成功的启动等于把整张 ESM 静态图连同 `@topos/*` 那十几个包一起验了一遍
   * （少铺任何一个都是 `ERR_MODULE_NOT_FOUND`），而后面三步各自钉住一件事：
   *
   *  - **写记录** —— 壳的发现机制唯一的输入。它不出现，壳就是轮询 30 秒超时；
   *  - **兑凭据** —— 那份凭据是一次性的，兑完盘上就没了。这一步同时验了"它烧掉了"；
   *  - **正常关停后记录消失** —— POSIX 使用 `SIGTERM`，Windows 使用宿主已有的
   *    stdin `shutdown` 行；Windows 的 `child.kill('SIGTERM')` 会强制终止，无法验证正常收场。
   *
   * **环境必须洗干净**：vitest 给 worker 注了 `NODE_PATH`（指向 pnpm 那个隐藏的提升
   * 目录），不摘掉的话，包里缺的依赖会从仓库里解析到，这一条就白设了——koffi 那次
   * 就是这么绿着的。
   */
  it('铺出来的那份后台服务真的起得来：写下连接记录、兑得出引导凭据、停得下来', async () => {
    const entry = path.join(staged, ...bundledHostEntry().slice('sidecar/'.length).split('/'));
    const home = await availableDaemonHome(staged);
    const record = path.join(home, 'daemon.json');
    const child = spawn(process.execPath, [entry, '--home', home], {
      cwd: tmpdir(),
      env: { ...buildLikeEnv(), TOPOS_HOME: home },
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    const noise: string[] = [];
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => noise.push(chunk));
    try {
      const armed = await pollForJson(
        record,
        (one) => one.bootstrap !== undefined,
        () => noise.join(''),
      );

      expect([armed.v, armed.address, armed.pid]).toEqual([2, '127.0.0.1', child.pid]);
      expect(armed.bootstrap).toMatch(/^[0-9a-f]{64}$/u);

      const answer = await fetch(`http://127.0.0.1:${String(armed.port)}/bootstrap`, {
        method: 'POST',
        headers: { 'x-topos-bootstrap': String(armed.bootstrap) },
      });
      const body = (await answer.json()) as { token?: string };

      expect(answer.status).toBe(200);
      expect(body.token).toMatch(/^[0-9a-f]{64}$/u);
      // **一次性**：兑完之后盘上那份就没了，第二次拿不到同一把。
      const burned = await pollForJson(
        record,
        (one) => one.bootstrap === undefined,
        () => noise.join(''),
      );
      expect(burned.bootstrap).toBeUndefined();

      // Windows 无法捕获 `child.kill('SIGTERM')`；用宿主与壳共用的跨平台关停行。
      if (process.platform === 'win32') {
        child.stdin.write('shutdown\n');
        child.stdin.end();
      } else {
        child.kill('SIGTERM');
      }

      expect(await pollUntil(() => !existsSync(record))).toBe(true);
    } finally {
      child.kill('SIGKILL');
      await rm(home, { recursive: true, force: true });
    }
  }, 180_000);

  it('拷过来的是实文件，不是指向 pnpm 虚拟仓库的软链', () => {
    // 照搬软链等于打了一个只在这台机器上成立的包：换台机器就是断链。
    expect([
      lstatSync(path.join(staged, 'node_modules', '@topos', 'core')).isSymbolicLink(),
      lstatSync(
        createRequire(path.join(staged, 'node_modules/@topos/core/package.json')).resolve('openai'),
      ).isSymbolicLink(),
    ]).toEqual([false, false]);
  });

  /**
   * **原生包装不上时，铺包当场失败。**
   *
   * 那些 `@koromix/koffi-*` 声明了 `os` / `cpu`，pnpm 默认只装本机那一份；缺了它，
   * 铺出来的包看着完整，装到目标机器上每条命令都跑不了，而**此前一个字都不会说**。
   *
   * 构建机可能已经安装全部平台的可选包，不能再用某个“外平台”猜缺失状态。
   * 这里在原生包解析这一环确定性地返回缺失，同时保留 ACL 与 koffi 两个前置环，
   * 因而无论在哪个平台、安装了哪些可选依赖，都能检验同一条失败路径。
   *
   * 与 `TOPOS_NODE_BINARY` 那条同一个规矩：交叉打包必须是一件说得清对错的事。
   */
  it('目标平台的原生包不在时当场报错，不铺一棵跑不起来的树', async () => {
    const target = 'x86_64-pc-windows-msvc';
    const nativeName = koffiNativePackage(target);
    const resolve = (name: string) =>
      name === nativeName
        ? undefined
        : { dir: '/runtime-package', entry: '/runtime-package/index.js' };

    await expect(stageWindowsLauncher(async () => undefined, target, resolve)).rejects.toThrow(
      nativeName,
    );
  }, 120_000);
});

/**
 * **交叉打包时，那个 Node 必须由调用方指定。**
 *
 * `stageNodeBinary` 缺省拷的是**当前正在跑的那个** Node（`process.execPath`）。
 * 在 macOS 上打 Windows 包时，它会把一个 Mach-O 的 node 装成 `topos-host-….exe`
 * ——而这件事**不报错**：包打得出来、装得上，只是 sidecar 起不来，界面永远
 * 停在"连接中"。工作流注释里"不交叉编译"那条讲的就是它。
 *
 * 给一个显式的口子之后，交叉打包变成一件说得清对错的事：喂对了就是对的，
 * 没喂就还是原来那个缺省。
 */
/**
 * **这一档必须用真的 `node` 跑，不能跑在 vitest 里。**
 *
 * 打包脚本靠 `createRequire` 解析可选依赖，而**vitest 给 worker 注了一个 `NODE_PATH`**，
 * 里面有 pnpm 那个隐藏的提升目录（`node_modules/.pnpm/node_modules/`）。于是
 * 「从 core 解析 koffi」这种写法在用例里解析得到、是绿的；而真正的构建入口是 Tauri 的
 * `beforeBuildCommand: node ./scripts/prepare-bundle.mjs`——**那里没有这个变量**，
 * 解析失败、返回 `undefined`、静默跳过，包里从来没有过 koffi，没有一条用例会红。
 *
 * 实测确认过：把解析改回从 core 出发，上面那一整档用例**一条都不红**。这不是断言
 * 写松了，是断言站错了层。因此这里起一个子进程，并且**把 `NODE_PATH` / `NODE_OPTIONS`
 * 从它的环境里摘掉**——不摘的话子进程照样继承污染，这一档就白设了。
 */
/** 与 `node ./scripts/prepare-bundle.mjs` 同样的环境：把测试跑器塞进来的那两个摘掉。 */
function buildLikeEnv(): NodeJS.ProcessEnv {
  const { NODE_PATH, NODE_OPTIONS, ...rest } = process.env;
  void NODE_PATH;
  void NODE_OPTIONS;
  return rest;
}

describe('用真 node 铺一遍（vitest 给 worker 注了 NODE_PATH，这一档专治那个）', () => {
  it('生产路径铺出来的树里，koffi 与它的 .node 都在', async () => {
    const target = await mkdtemp(path.join(tmpdir(), 'topos-sidecar-real-'));
    const script = pathToFileURL(path.join(root, 'scripts', 'build-sidecar.mjs')).href;
    try {
      await promisify(execFile)(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `const m = await import(${JSON.stringify(script)});\nawait m.stageSidecar(${JSON.stringify(target)});`,
        ],
        { cwd: root, env: buildLikeEnv() },
      );

      const koffi = path.join(target, 'node_modules', 'koffi');
      const native = path.join(
        target,
        'node_modules',
        ...koffiNativePackage(hostTriple()).split('/'),
      );
      expect([
        existsSync(path.join(koffi, 'index.cjs')),
        readdirSync(native, { recursive: true }).some(
          (entry) => typeof entry === 'string' && entry.endsWith('.node'),
        ),
      ]).toEqual([true, true]);
    } finally {
      await rm(target, { recursive: true, force: true });
    }
  }, 180_000);
});

describe('交叉打包时的 Node', () => {
  it('显式指定了就用那一份，不用当前进程这个', async () => {
    const fake = path.join(tmpdir(), `topos-fake-node-${String(process.pid)}`);
    /*
     * **开头两个字节必须是真的 PE 头**（`MZ`）：`stageNodeBinary` 现在会核对魔数
     * 与目标三元组对不对得上。此前这里是一句中文，那时没有这道闸——而正是没有它，
     * 一个 Mach-O 的 node 被拷成 `.exe` 发进了安装包。
     */
    await writeFile(fake, Buffer.concat([Buffer.from([0x4d, 0x5a]), Buffer.from('可辨认的字节')]));
    // 落点同样走临时目录：写真实的 `src-tauri/binaries/` 会踩掉上一次打包留下的产物。
    const dir = await mkdtemp(path.join(tmpdir(), 'topos-stage-pick-'));
    try {
      const target = await stageNodeBinary('x86_64-pc-windows-msvc', fake, dir);

      expect(path.basename(target)).toBe('topos-host-x86_64-pc-windows-msvc.exe');
      expect(await readFile(target, 'utf8')).toBe('MZ可辨认的字节');
    } finally {
      await rm(fake, { force: true });
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('不指定就还是当前进程那个——缺省没被改掉', async () => {
    const target = await stageNodeBinary(hostTriple());

    expect((await stat(target)).size).toBe((await stat(process.execPath)).size);
  });
});

/**
 * **要铺进包的，和要构建的，必须是同一份清单。**
 *
 * 实测撞到过：`@topos/doctor` 是新加的包，`stageSidecar` 把它的 `dist` 铺进 sidecar，
 * 而 `prepareBundle` 的构建清单里只有 core / host / app——**漏了它**。后果不是报错：
 * `stageSidecar` 只检查 `dist` 存不存在、不看新不新，于是包里装的是上一次手工构建
 * 留下的旧 doctor，而打包全程一个字都不说。
 *
 * 这是本仓反复禁止的那个形状：同一件事（"哪些包要进这个安装包"）列了两遍。
 * 一处定义之后，新增一个要铺的包时，忘了构建它这件事在结构上就不可能发生。
 */
describe('铺进 sidecar 的包与要构建的包是同一份清单', () => {
  it('catalog 包名只从 desktop 发行策略读取，平台不复制提供方名单', () => {
    const policy = JSON.parse(
      readFileSync(
        path.join(root, '..', '..', 'distribution', 'topos-plugin-bundles.json'),
        'utf8',
      ),
    ) as { profiles: { desktop: { plugins: readonly { package: string }[] } } };
    expect(DESKTOP_CATALOG_PACKAGES).toEqual(
      policy.profiles.desktop.plugins.map((selection) => selection.package),
    );
  });

  it('独立 catalog 根包含策略选择的每个插件及其运行入口', () => {
    const catalog = JSON.parse(
      readFileSync(path.join(PLUGIN_CATALOG_DIR, 'plugin-catalog.json'), 'utf8'),
    ) as {
      entries: readonly {
        manifest: { id: string; runtime: { entry: string } };
        packageRoot: string;
      }[];
    };
    expect(catalog.entries.map((entry) => entry.manifest.id).sort()).toEqual(
      [...DESKTOP_CATALOG_PACKAGES].sort(),
    );
    for (const entry of catalog.entries) {
      const packageRoot = path.join(PLUGIN_CATALOG_DIR, entry.packageRoot);
      expect(existsSync(path.join(packageRoot, 'package.json'))).toBe(true);
      expect(existsSync(path.join(packageRoot, entry.manifest.runtime.entry))).toBe(true);
    }
  });

  it('清单里有 doctor——它是新加的包，最容易被漏掉的那个', () => {
    expect(SIDECAR_PACKAGES.map((one) => one.name)).toContain('@topos/doctor');
  });

  it('`prepareBundle` 把清单里每一个都构建了，一个不少', () => {
    const built: string[] = [];
    prepareBundle(hostTriple(), (name, _command, args) => {
      void name;
      for (let at = 0; at < args.length; at += 1) {
        if (args[at] === '--filter') {
          built.push(args[at + 1] ?? '');
        }
      }
    });

    for (const name of DESKTOP_RUNTIME_PACKAGES) {
      expect(built).toContain(name);
    }
  });

  it('sidecar 包树交给 pnpm 递归构建，由 workspace 拓扑决定先后', () => {
    const invocations: string[][] = [];
    prepareBundle(hostTriple(), (_name, _command, args) => {
      invocations.push([...args]);
    });

    expect(invocations[0]).toContain('--recursive');
  });

  it('界面那一份也得构建——它不进 sidecar，但 `frontendDist` 指着它', () => {
    const built: string[] = [];
    prepareBundle(hostTriple(), (name, _command, args) => {
      void name;
      const at = args.indexOf('--filter');
      if (at >= 0) {
        built.push(args[at + 1] ?? '');
      }
    });

    expect(built).toContain('@topos/app');
  });
});

/**
 * **喂错平台的 Node 要当场抛，不能等到用户的机器上。**
 *
 * 实测撞到过：在 macOS 上打 Windows 包时忘了给 `TOPOS_NODE_BINARY`，于是一个
 * Mach-O 的 arm64 二进制被拷成 `topos-host-x86_64-pc-windows-msvc.exe` 装进了安装包。
 * 用户装上之后 Windows 报「由于与 64 位版本的 Windows 不兼容，host 进程无法启动」
 * ——而**这条链上此前没有任何一处会红**：包打得出来、体积正常、测试全绿。
 *
 * 上面那两条用例测的是「拷了哪个文件」，测不到「拷进去的东西能不能在目标平台上跑」，
 * 这就是断言站错了层。
 *
 * 判据取**文件魔数**而不是文件名或后缀：后缀是我们自己拼上去的，它永远"对"。
 * 认不出的格式一律拒——这条路径上放行的代价是一个装得上、起不来的包，
 * 而它到用户手里之前没有第二道关。koffi 那一份（`stageWindowsLauncher`）早就是
 * 这么做的；Node 本体比它更要紧，却一直只在注释里提醒。
 */
describe('Node 二进制的平台要与目标三元组对得上', () => {
  /** 造一个只有魔数的假二进制。判据只看开头几个字节，后面是什么无所谓。 */
  async function fakeBinary(name: string, magic: readonly number[]): Promise<string> {
    const file = path.join(tmpdir(), `topos-magic-${name}-${String(process.pid)}`);
    await writeFile(file, Buffer.from([...magic, 0x00, 0x01, 0x02, 0x03]));
    return file;
  }

  const MACH_O_ARM64 = [0xcf, 0xfa, 0xed, 0xfe];
  const PE = [0x4d, 0x5a];
  const ELF = [0x7f, 0x45, 0x4c, 0x46];

  it('拿 macOS 的 Node 打 Windows 包：当场抛，且说得出该怎么办', async () => {
    const fake = await fakeBinary('macho', MACH_O_ARM64);
    try {
      await expect(stageNodeBinary('x86_64-pc-windows-msvc', fake)).rejects.toThrow(
        /TOPOS_NODE_BINARY/u,
      );
    } finally {
      await rm(fake, { force: true });
    }
  });

  it('拿 Windows 的 Node 打 macOS 包：同样拒', async () => {
    const fake = await fakeBinary('pe', PE);
    try {
      await expect(stageNodeBinary('aarch64-apple-darwin', fake)).rejects.toThrow();
    } finally {
      await rm(fake, { force: true });
    }
  });

  /**
   * **落点用临时目录，绝不写真实的 `src-tauri/binaries/`。**
   *
   * 第一版就是直接写真目录的，后果隔着一整个包才现形：这条用例对
   * `aarch64-apple-darwin` 跑那一遍时，用 4 字节的假二进制**覆盖了本机那份真的 Node**，
   * 跑完又在 `finally` 里删掉——于是 `cargo test` 报
   * `resource path 'binaries/topos-host-…' doesn't exist`，看起来像 Rust 那边坏了。
   */
  it('对得上就照放——三个平台各一条', async () => {
    const cases = [
      ['x86_64-pc-windows-msvc', 'pe-ok', PE],
      ['aarch64-apple-darwin', 'macho-ok', MACH_O_ARM64],
      ['x86_64-unknown-linux-gnu', 'elf-ok', ELF],
    ] as const;
    const dir = await mkdtemp(path.join(tmpdir(), 'topos-stage-ok-'));
    try {
      for (const [triple, name, magic] of cases) {
        const fake = await fakeBinary(name, magic);
        try {
          const target = await stageNodeBinary(triple, fake, dir);
          expect(path.basename(target)).toContain(triple);
        } finally {
          await rm(fake, { force: true });
        }
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('认不出的格式一律拒——放行的代价是一个装得上、起不来的包', async () => {
    const fake = await fakeBinary('script', [0x23, 0x21, 0x2f, 0x62]); // `#!/b`
    try {
      await expect(stageNodeBinary('x86_64-pc-windows-msvc', fake)).rejects.toThrow();
    } finally {
      await rm(fake, { force: true });
    }
  });
});

describe('打包用哪一份 Node', () => {
  it('给了 TOPOS_NODE_BINARY 就用它', () => {
    expect(nodeBinarySource({ TOPOS_NODE_BINARY: '/tmp/node.exe' })).toBe('/tmp/node.exe');
  });

  it('空串与没给一样，退回当前进程那个——半个配置不许当配置用', () => {
    expect(nodeBinarySource({ TOPOS_NODE_BINARY: '   ' })).toBe(process.execPath);
    expect(nodeBinarySource({})).toBe(process.execPath);
  });

  it('目标 Node 的二进制与版本必须成对提供', () => {
    expect(() => nodeVersionForStamp('/tmp/node.exe', {})).toThrow(/TOPOS_NODE_VERSION/u);
    expect(() => nodeVersionForStamp(process.execPath, { TOPOS_NODE_VERSION: 'v22.17.0' })).toThrow(
      /TOPOS_NODE_BINARY/u,
    );
  });

  it('buildSidecar 把目标 Node 版本接到构建信息', async () => {
    const target = await mkdtemp(path.join(tmpdir(), 'topos-sidecar-stamp-'));
    try {
      await buildSidecar('x86_64-pc-windows-msvc', '/tmp/node.exe', {
        binariesDir: target,
        env: { TOPOS_NODE_VERSION: 'v22.17.0' },
        sidecarDir: target,
        stageNodeBinary: async () => path.join(target, 'topos-host.exe'),
        stagePluginCatalog: async () => target,
        stageSidecar: async () => target,
      });
      const stamp = JSON.parse(await readFile(path.join(target, 'sidecar.json'), 'utf8')) as {
        node: string;
      };
      expect(stamp.node).toBe('v22.17.0');
    } finally {
      await rm(target, { recursive: true, force: true });
    }
  });
});

/**
 * **宿主的每一个 workspace 运行时依赖都得在铺包清单里。**
 *
 * `run-wiring.ts` 顶层 import 六个能力块插件。少铺任何一个，Node 在**加载宿主入口
 * 那一刻**就以 `ERR_MODULE_NOT_FOUND` 死掉——桌面端的现象是 sidecar 起不来，
 * 而 `tauri build` 全程一个字都不说（它只管把目录塞进包里）。
 *
 * 这个洞不是某一次搬家引进的：记忆 / 上下文 / 流程三块外置时就漏了，工作项 /
 * 子代理 / 团队三块又照原样扩大了三倍。判据因此**从依赖表推**，而不是再手写一份
 * 名单——手写的那份正是漏掉的方式。下次再搬一块能力出去，这条会红。
 */
describe('铺包清单覆盖宿主的全部 workspace 依赖', () => {
  /** 一个包声明的 workspace 依赖。清单该不该有它，判据从这里推，不手写名单。 */
  function workspaceDepsOf(dir: string): readonly string[] {
    const manifest = JSON.parse(
      readFileSync(path.join(root, '..', dir, 'package.json'), 'utf8'),
    ) as {
      dependencies?: Readonly<Record<string, string>>;
    };
    return Object.entries(manifest.dependencies ?? {})
      .filter(([, range]) => range.startsWith('workspace:'))
      .map(([name]) => name);
  }

  it('`topos-host` 的 dependencies 里每一个 workspace 包都在 SIDECAR_PACKAGES 里', () => {
    const workspaceDeps = workspaceDepsOf('topos-host');
    const staged = new Set<string>(SIDECAR_PACKAGES.map((one) => one.name));

    // 防空头支票：依赖表塌成空的话，下面那条永远成立。
    expect(workspaceDeps.length).toBeGreaterThanOrEqual(6);
    expect(workspaceDeps.filter((name) => !staged.has(name))).toEqual([]);
  });

  /**
   * **壳要执行的那个入口就是宿主自己**，因此上面那条规则已经覆盖得完整。
   *
   * 这里曾经还有两条，守的是"命令行也得在清单里"——那时壳按需拉起走的是
   * `topos daemon start`。命令行那套后台服务被收编之后（壳直接执行宿主的入口脚本），
   * 那两条守的东西整个不存在了，而**继续留着它们比删掉更坏**：它们会把一支
   * 24 MB、一个字节都买不到东西的第三方依赖钉在包里。
   *
   * 判据不手写：壳自己在 `lib.rs` 里写着去哪儿找它，那条路径落在 sidecar 的**包根上**
   * （宿主是原样铺开的那一份，不在 `node_modules/` 里）。
   */
  it('壳要执行的那个入口落在宿主原样铺开的那一份上，不在 node_modules 里', () => {
    expect(bundledHostEntry()).not.toContain('node_modules');
    expect(bundledHostEntry().endsWith('/bin/topos-host.mjs')).toBe(true);
  });
});

/**
 * 把 Node sidecar 装进壳里。
 *
 * ## 为什么需要这一步
 *
 * `spawn_host` 此前是 `Command::new("topos-host")`——**从 PATH 找**。开发机上
 * pnpm 把 workspace 的 bin 链进了 PATH，于是 `tauri dev` 一切正常；而打出来的
 * `.app` 里既没有这个可执行文件，也没有 Node。装到别人机器上，窗口起得来，
 * 界面永远停在"连接中"，没有任何一处报错。
 *
 * ## 为什么不把 JS 打成单文件
 *
 * `@topos/core` 的 `BUILTIN_PROMPTS_DIR` / `BUILTIN_ASSETS_DIR` 都从
 * `import.meta.url` 回推 `../../prompts`、`../../assets`（见 `composition/prompts.ts`
 * 与 `composition/assets.ts` 的注释：源码跑测试与产物跑生产因此指向同一份）。
 * 打成单文件，这两个常量就指向一个不存在的地方——**系统提示词整份装配不出来**，
 * 而那是 fail-open 的反面：运行直接起不来。
 *
 * 所以照原样铺一棵包树。依赖是可枚举的，不需要打包器：
 *
 * ```
 * sidecar/
 *   package.json  bin/  dist/          <- @topos/host 原样
 *   node_modules/@topos/core/          <- 含 prompts/ 与 assets/，层级不动
 *   node_modules/openai/               <- core 的唯一硬依赖（peer 全可选）
 * ```
 *
 * ## Node 二进制就是那个 externalBin
 *
 * Tauri 的 `externalBin` 要一个可执行文件，我们给它 **Node 本体**（按 README
 * 的约定**不做压缩**）。壳启动时执行 `<sidecar> <resources>/sidecar/bin/topos-host.mjs`。
 * 这样不引入 SEA / postject / 打包器三条工具链，代价是包大一些——那是这个项目
 * 早就写在 README 里的取舍（安装包目标 40–70 MB）。
 */
import { cp, mkdir, rm, stat, writeFile, chmod, copyFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const desktopRoot = path.resolve(here, '..');
export const repoRoot = path.resolve(desktopRoot, '..', '..');

/** 产物落点。两处都在 `src-tauri/` 下，因为 `tauri.conf.json` 的路径以它为基准。 */
export const SIDECAR_DIR = path.join(desktopRoot, 'src-tauri', 'sidecar');
export const BINARIES_DIR = path.join(desktopRoot, 'src-tauri', 'binaries');

/**
 * Tauri 认的目标三元组。**必须带**：`externalBin` 在构建时找的是
 * `<name>-<triple>`，名字对不上它会安静地什么都不打进去。
 *
 * 交叉编译时由调用方显式给（CI 就是这么做的）；不给即按本机推断。
 */
export function hostTriple(platform = process.platform, arch = process.arch) {
  const cpu = arch === 'arm64' ? 'aarch64' : 'x86_64';
  if (platform === 'darwin') {
    return `${cpu}-apple-darwin`;
  }
  if (platform === 'win32') {
    return `${cpu}-pc-windows-msvc`;
  }
  if (platform === 'linux') {
    return `${cpu}-unknown-linux-gnu`;
  }
  throw new Error(`不支持的平台：${platform}`);
}

/** Windows 上可执行文件要带后缀，否则 Tauri 找不到它。 */
export function sidecarBinaryName(triple) {
  return `topos-host-${triple}${triple.includes('windows') ? '.exe' : ''}`;
}

async function exists(target) {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

/**
 * `openai` 的**真实**落点。
 *
 * 不能照着 `packages/topos-core/node_modules/openai` 直接拷：pnpm 那里是一条
 * 指向虚拟仓库的符号链接，连同它的 `.pnpm/` 路径一起拷过去，装到别的机器上
 * 就是一条断链。从 core 的位置解析，拿到的是可以整棵复制的真目录。
 */
export function openaiDir() {
  const fromCore = createRequire(
    pathToFileURL(path.join(repoRoot, 'packages', 'topos-core', 'dist', 'index.js')),
  );
  /*
   * 解析入口再回溯到包根。**不能直接 resolve `openai/package.json`**：
   * 它不在这个包的 `exports` 里，Node 会以 `ERR_PACKAGE_PATH_NOT_EXPORTED` 拒绝。
   */
  const entry = fromCore.resolve('openai');
  const root = entry.split(`${path.sep}openai${path.sep}`)[0];
  if (root === undefined || root === entry) {
    throw new Error(`从 ${entry} 回溯不出 openai 的包根`);
  }
  return path.join(root, 'openai');
}

/**
 * 从 core 的位置解析一个包的**真实**包根，理由与 {@link openaiDir} 一字不差。
 * 解析不到返回 `undefined`——可选依赖装不上是允许的形态。
 */
function optionalPackageDir(name) {
  const fromCore = createRequire(
    pathToFileURL(path.join(repoRoot, 'packages', 'topos-core', 'dist', 'index.js')),
  );
  const marker = `${path.sep}${name.split('/').join(path.sep)}${path.sep}`;
  let entry;
  try {
    entry = fromCore.resolve(name);
  } catch {
    return undefined;
  }
  const root = entry.split(marker)[0];
  if (root === undefined || root === entry) {
    throw new Error(`从 ${entry} 回溯不出 ${name} 的包根`);
  }
  return path.join(root, ...name.split('/'));
}

/**
 * Windows 受限令牌启动器与它的 FFI 依赖（`topos-windows-runnable` D-W6）。
 *
 * **少了它们，Windows 上第一次调命令工具就是 `SANDBOX_UNAVAILABLE` → 终止整轮**，
 * 而在 macOS 上打包、在 macOS 上测试的人一辈子看不到这个后果——这正是打包测试
 * 要盯住它的理由。
 *
 * 三平台都铺：包体积代价很小，而按平台分叉会让 macOS 上打出来的包与 Windows 上
 * 打出来的包内容不同，那种差异只在用户机器上现形。
 */
const OPTIONAL_RUNTIME_PACKAGES = ['@deepseek-ai/dsh-sandbox-windows-acl', 'koffi'];

/**
 * 铺出 sidecar 的包树。**每一份都 `dereference`**：pnpm 的 workspace 依赖是
 * 符号链接，照搬链接等于打了一个只在这台机器上成立的包。
 */
export async function stageSidecar(target = SIDECAR_DIR) {
  const host = path.join(repoRoot, 'packages', 'topos-host');
  const core = path.join(repoRoot, 'packages', 'topos-core');
  for (const needed of [path.join(host, 'dist'), path.join(core, 'dist')]) {
    if (!(await exists(needed))) {
      throw new Error(`${needed} 不存在：先 build 再打包（本脚本不替你决定构建顺序）`);
    }
  }
  await rm(target, { recursive: true, force: true });
  await mkdir(path.join(target, 'node_modules', '@topos'), { recursive: true });

  const copy = (from, to) =>
    cp(from, path.join(target, to), { recursive: true, dereference: true });
  await copy(path.join(host, 'package.json'), 'package.json');
  await copy(path.join(host, 'bin'), 'bin');
  await copy(path.join(host, 'dist'), 'dist');
  /*
   * **`prompts` 与 `assets` 一个都不能少**，且必须与 `dist` 同级——那两个常量
   * 回推的就是这一层。少了 `prompts/`，系统提示词装配当场抛错；少了 `assets/`，
   * 内置技能与专家的清单是空的，而**那一条不报错**，模型只会说自己没有技能。
   */
  for (const part of ['package.json', 'dist', 'prompts', 'assets']) {
    await copy(path.join(core, part), path.join('node_modules', '@topos', 'core', part));
  }
  await copy(openaiDir(), path.join('node_modules', 'openai'));
  for (const name of OPTIONAL_RUNTIME_PACKAGES) {
    const from = optionalPackageDir(name);
    if (from !== undefined) {
      await copy(from, path.join('node_modules', ...name.split('/')));
    }
  }
  return target;
}

/**
 * 把 Node 本体放成 Tauri 要的那个名字。
 *
 * 用**当前正在跑的这个** Node（`process.execPath`）：它与用来跑测试、跑构建的
 * 是同一个，版本对不上这件事就不可能悄悄发生。交叉打包时由调用方换掉。
 */
export async function stageNodeBinary(triple = hostTriple(), source = process.execPath) {
  await mkdir(BINARIES_DIR, { recursive: true });
  const target = path.join(BINARIES_DIR, sidecarBinaryName(triple));
  await copyFile(source, target);
  await chmod(target, 0o755);
  return target;
}

/** 记一份构建现场：出问题时"这个包里装的是哪个 Node"要答得出来。 */
export async function writeStamp(triple, target = SIDECAR_DIR) {
  await writeFile(
    path.join(target, 'sidecar.json'),
    `${JSON.stringify({ triple, node: process.version, entry: 'bin/topos-host.mjs' }, null, 2)}\n`,
  );
}

/**
 * 打包用的那份 Node。
 *
 * 缺省是**当前正在跑的这个**（版本对不上这件事就不可能悄悄发生）。交叉打包时
 * 必须显式换掉：在 macOS 上打 Windows 包而不换，装进去的是一个 Mach-O 文件，
 * 而**这件事不报错**——包打得出来、装得上，只是 sidecar 起不来。
 */
export function nodeBinarySource(env = process.env) {
  const configured = env.TOPOS_NODE_BINARY;
  return configured !== undefined && configured.trim() !== ''
    ? configured.trim()
    : process.execPath;
}

export async function buildSidecar(triple = hostTriple(), source = nodeBinarySource()) {
  await stageSidecar();
  await stageNodeBinary(triple, source);
  await writeStamp(triple);
  return { sidecar: SIDECAR_DIR, binary: path.join(BINARIES_DIR, sidecarBinaryName(triple)) };
}

const launched =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (launched) {
  const triple = process.argv[2] ?? hostTriple();
  const made = await buildSidecar(triple);
  process.stdout.write(`sidecar → ${made.sidecar}\nnode → ${made.binary}\n`);
}

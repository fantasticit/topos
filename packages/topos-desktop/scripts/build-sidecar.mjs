import { existsSync, readFileSync, readdirSync } from 'node:fs';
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
 *   node_modules/@topos/doctor/        <- 环境自检（裸包名 + /node 两个子路径）
 *   node_modules/@topos/core/node_modules/openai/ <- 跟随真实消费包的外部硬依赖
 * ```
 *
 * ## Node 二进制就是那个 externalBin
 *
 * Tauri 的 `externalBin` 要一个可执行文件，我们给它 **Node 本体**（按 README
 * 的约定**不做压缩**）。壳启动时执行 `<sidecar> <resources>/sidecar/bin/topos-host.mjs`。
 * 这样不引入 SEA / postject / 打包器三条工具链，代价是包大一些——那是这个项目
 * 早就写在 README 里的取舍（安装包目标 40–70 MB）。
 */
import { chmod, copyFile, cp, mkdir, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { selectNativeDependencies } from './stage-native-dependencies.mjs';
import { assertNativeBinariesMatchTarget } from './native-binary-gate.mjs';
import { stageExternalRuntimeDependencies } from './stage-runtime-dependencies.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const desktopRoot = path.resolve(here, '..');
export const repoRoot = path.resolve(desktopRoot, '..', '..');

/** 产物落点。两处都在 `src-tauri/` 下，因为 `tauri.conf.json` 的路径以它为基准。 */
export const SIDECAR_DIR = path.join(desktopRoot, 'src-tauri', 'sidecar');
export const BINARIES_DIR = path.join(desktopRoot, 'src-tauri', 'binaries');
export const PLUGIN_CATALOG_DIR = path.join(desktopRoot, 'src-tauri', 'plugin-catalog');
const PLUGIN_POLICY_FILE = path.join(repoRoot, 'distribution', 'topos-plugin-bundles.json');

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
 * 从**指定位置**解析一个可选包的真实包根。硬依赖由
 * `stage-runtime-dependencies.mjs` 统一递归铺设；这里仅处理目标平台相关的可选原生链。
 * 解析不到返回 `undefined`——可选依赖装不上是允许的形态。
 *
 * **`from` 必须是真正依赖它的那个包**，不能一律从 core 出发。pnpm 的布局是严格的：
 * 一个包的 `node_modules` 里只有它自己声明过的依赖。`koffi` 是受限令牌启动器的依赖、
 * 不是 core 的，从 core 解析它必然 `MODULE_NOT_FOUND`——**而那条路径静默返回
 * `undefined`**，于是 koffi 从来没进过包。
 *
 * 这个洞此前被用例盖住了：vitest 走的是 vite 的解析器，它看得见 pnpm 那个隐藏的
 * 提升目录（`node_modules/.pnpm/node_modules/`），于是用例是绿的；而真正跑打包的
 * `node scripts/build-sidecar.mjs` 用的是 Node 自己的解析，看不见。**用例绿，包是空的。**
 */
function optionalPackageDir(
  name,
  from = path.join(repoRoot, 'packages', 'topos-core', 'dist', 'index.js'),
) {
  const require_ = createRequire(from.startsWith('file:') ? from : pathToFileURL(from));
  const marker = `${path.sep}${name.split('/').join(path.sep)}${path.sep}`;
  let entry;
  try {
    entry = require_.resolve(name);
  } catch {
    return undefined;
  }
  const root = entry.split(marker)[0];
  if (root === undefined || root === entry) {
    throw new Error(`从 ${entry} 回溯不出 ${name} 的包根`);
  }
  return { dir: path.join(root, ...name.split('/')), entry };
}

/** 三元组 → koffi 那份原生二进制所在的包名。**按目标平台，不按本机。** */
export function koffiNativePackage(triple) {
  const platform = platformOfTriple(triple);
  const cpu = triple.startsWith('aarch64') ? 'arm64' : 'x64';
  return `@koromix/koffi-${platform}-${cpu}`;
}

/** 三元组里的平台段。名字与 `process.platform` 对齐——koffi 拼包名用的就是它。 */
function platformOfTriple(triple) {
  if (triple.includes('windows')) {
    return 'win32';
  }
  return triple.includes('darwin') ? 'darwin' : 'linux';
}

/** 三元组 → 依赖铺设按哪个平台裁决可选原生包（与 package.json 的 `os` / `cpu` 同一口径）。 */
export function dependencyTargetOf(triple) {
  return { os: platformOfTriple(triple), cpu: triple.startsWith('aarch64') ? 'arm64' : 'x64' };
}

/** 受限令牌启动器的包名（`topos-windows-runnable` D-W6）。 */
const WINDOWS_ACL_PACKAGE = '@deepseek-ai/dsh-sandbox-windows-acl';

/** Windows 产物缺少 ACL 启动器时必须停在打包期，不能交付一个没有沙箱的 EXE。 */
export function requireWindowsAclPackage(triple, acl) {
  if (acl === undefined && platformOfTriple(triple) === 'win32') {
    throw new Error(
      `目标 ${triple} 必须包含 ${WINDOWS_ACL_PACKAGE}，但构建环境没有安装它。` +
        '请先运行 pnpm install，并确认未禁用 optionalDependencies。',
    );
  }
  return acl;
}

/**
 * 铺 Windows 受限令牌启动器**这一整条依赖链**。
 *
 * **少了它，Windows 上第一次调命令工具就是 `SANDBOX_UNAVAILABLE` → 终止整轮**，
 * 而在 macOS 上打包、在 macOS 上测试的人一辈子看不到这个后果——这正是打包测试
 * 要盯住它的理由。
 *
 * 链有三环，一环都不能少，且**每一环都要从上一环的位置去解析**（pnpm 的布局是
 * 严格的，见 `optionalPackageDir`）：
 *
 * ```
 * @topos/core → @deepseek-ai/dsh-sandbox-windows-acl → koffi → @koromix/koffi-<平台>-<架构>
 * ```
 *
 * 最后一环是**那个 `.node` 本体**：koffi 3.x 自己只有加载器，加载时按
 * `<koffi>/../../@koromix/koffi-<平台>-<架构>` 去找二进制。少了它，装出来的包里
 * 是一个加载不了的加载器——而后端的 `supports()` 只看得见 runner 与 node 都在，
 * 照样判沙箱可用，于是每条命令在 `require('koffi')` 处炸、被归因成"你的命令失败了"。
 * 实测原话：「powershell 工具当前因 native module 缺失无法执行」。
 *
 * 装不上就**当场抛**，不静默跳过：pnpm 只装本机那一份（那些包声明了 `os` / `cpu`），
 * 因此在 macOS 上打 Windows 包时它必然缺——那正是最该响的一刻。
 */
export async function stageWindowsLauncher(copy, triple, resolve = optionalPackageDir) {
  if (platformOfTriple(triple) !== 'win32') {
    return;
  }
  const acl = requireWindowsAclPackage(triple, resolve(WINDOWS_ACL_PACKAGE));
  // Windows 目标下 `requireWindowsAclPackage` 要么返回真实包，要么已经抛错。
  await copy(acl.dir, path.join('node_modules', ...WINDOWS_ACL_PACKAGE.split('/')));

  const koffi = resolve('koffi', acl.entry);
  if (koffi === undefined) {
    throw new Error(
      `${WINDOWS_ACL_PACKAGE} 装上了，但从它解析不到 koffi——受限令牌启动器就是靠它发 Win32 调用的。先跑 pnpm install。`,
    );
  }
  await copy(koffi.dir, path.join('node_modules', 'koffi'));

  const nativeName = koffiNativePackage(triple);
  const native = resolve(nativeName, koffi.entry);
  if (native === undefined) {
    throw new Error(
      `目标 ${triple} 要的 ${nativeName} 不在本机：koffi 的 .node 就在这个包里，` +
        '少了它，装出来的包在目标机器上每一条命令都跑不了，而且不会报错。' +
        '本机跑本机的三元组即可；要交叉打包，先让 pnpm 装上那个平台的可选依赖' +
        '（package.json 里配 pnpm.supportedArchitectures，或在目标平台上打包）。',
    );
  }
  await copy(native.dir, path.join('node_modules', ...nativeName.split('/')));
}

/**
 * 铺出 sidecar 的包树。**每一份都 `dereference`**：pnpm 的 workspace 依赖是
 * 符号链接，照搬链接等于打了一个只在这台机器上成立的包。
 */
/**
 * **要铺进 sidecar 的那几个包——唯一的一份清单。**
 *
 * `prepare-bundle.mjs` 按它决定构建谁，本文件按它决定铺谁。**两处各列一遍必然漏**：
 * `@topos/doctor` 是新加的包，它进了这里的铺包列表、却没进那边的构建列表，于是
 * 装进包里的是上一次手工构建留下的旧 `dist`——而 `stageSidecar` 只检查 `dist`
 * 存不存在、不看新不新，打包全程一个字都不说。
 *
 * `@topos/app` **不在这里**：它不进 sidecar，是 `frontendDist` 指着的那份界面产物。
 *
 * ## 能力块插件也在这里，而它们此前一个都不在
 *
 * `topos-host` **顶层 import** 这一批包（凡是被宿主装配的能力块插件，
 * 不分种类）。它们不在这张清单里的时候，装出来的 sidecar 里
 * `node_modules/@topos/` 下压根没有它们——Node 在**加载宿主入口那一刻**就以
 * `ERR_MODULE_NOT_FOUND` 死掉，桌面端的现象是 sidecar 起不来。
 *
 * 这不是本次外置引进的：最早几块能力搬走时就漏了，只是那时没人打过一次
 * 真包。后来每搬一块，同一个洞都照原样扩大一份，于是在这里一次补齐——**判据是「宿主的运行时依赖里每一个 workspace 包都得在这张清单里」**，
 * 由 `test/sidecar-bundle.test.ts` 的一条用例钉住，下次再搬一块能力照样会红。
 *
 * ## 壳要执行的那个 Node 程序**就是宿主自己**，因此上面那条规则已经够
 *
 * 壳不再 spawn 自己的 sidecar：它读 `daemon.json` 找后台
 * 服务，找不到就把它拉起来一次（`daemon.rs` 的 `launch_daemon`）。
 *
 * 这里曾经还铺 `@topos/cli`，理由是那次拉起走的是 `topos daemon start`。**那条路本身
 * 是错的**：命令行那套后台服务根本不启动宿主，拉起来的进程没有控制面、没有任务存储
 * 存储、没有调度器，写的也是另一个文件名（现象是壳成功 spawn、子进程打印「已启动」、
 * 然后壳轮询 30 秒超时）。壳改为直接执行宿主的入口脚本之后，命令行进包的理由整个
 * 没有了，而它的代价是实打实的：它带一支**第三方**依赖（`ink` → react /
 * react-reconciler / es-toolkit / yoga-layout…… 38 个包、约 24 MB），宿主没有这一支。
 * 一个字节都买不到东西的 24 MB，因此退了回去。
 */

/** 发布包集合来自宿主实际运行依赖，不按提供方名称维护第二份白名单。 */
export const SIDECAR_PACKAGES = runtimeWorkspacePackages();

/** 桌面发行策略选择的插件包。具体名称只存在于唯一策略文件，不在平台代码里复制。 */
export const DESKTOP_CATALOG_PACKAGES = desktopCatalogPackageNames();

/** 构建输入是 sidecar 依赖闭包与 catalog 插件的并集。 */
export const DESKTOP_RUNTIME_PACKAGES = Object.freeze([
  ...new Set([...SIDECAR_PACKAGES.map((one) => one.name), ...DESKTOP_CATALOG_PACKAGES]),
]);

function desktopCatalogPackageNames() {
  const policy = JSON.parse(readFileSync(PLUGIN_POLICY_FILE, 'utf8'));
  const plugins = policy?.profiles?.desktop?.plugins;
  if (!Array.isArray(plugins)) {
    throw new Error('插件发行策略缺少 desktop profile。');
  }
  return Object.freeze(
    plugins.map((selection) => {
      if (typeof selection?.package !== 'string' || selection.package.trim() === '') {
        throw new Error('desktop 插件发行策略含无效包名。');
      }
      return selection.package;
    }),
  );
}

/**
 * 生成独立 catalog 物理根；插件字节不再靠 Host 依赖闭包进入 sidecar。
 *
 * **三元组必须传下来**：catalog 的依赖闭包里有按平台分发的原生包（如 koffi），
 * 不传就按构建机裁决——交叉打 Windows 包时装进去的是 darwin-arm64 的 Mach-O。
 */
export async function stagePluginCatalog(target = PLUGIN_CATALOG_DIR, triple = hostTriple()) {
  // `prepare-bundle` 会先加载本模块、再构建运行时包。这里必须延迟加载产物，
  // 否则干净检出尚无 `dist/` 时，连构建步骤本身都进不去。
  const { stageWorkspaceBundledPluginCatalog } =
    await import('../../topos-plugin-runtime/dist/index.js');
  const policyText = await readFile(PLUGIN_POLICY_FILE, 'utf8');
  const nativeTarget = dependencyTargetOf(triple);
  const catalog = await stageWorkspaceBundledPluginCatalog(
    repoRoot,
    policyText,
    'desktop',
    target,
    {
      target: nativeTarget,
      // 目标裁剪会删文件，必须先于目录摘要与内容寻址，不能在封存后再改发行物。
      prepareRuntimeDependencies: (root) =>
        selectNativeDependencies(root, `${nativeTarget.os}-${nativeTarget.cpu}`),
    },
  );
  await writeFile(
    path.join(target, 'plugin-catalog.json'),
    `${JSON.stringify(catalog, undefined, 2)}\n`,
  );
  return target;
}
function runtimeWorkspacePackages() {
  const packagesRoot = path.join(repoRoot, 'packages');
  const packages = new Map();
  for (const entry of readdirSync(packagesRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const file = path.join(packagesRoot, entry.name, 'package.json');
    if (!existsSync(file)) {
      continue;
    }
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    packages.set(manifest.name, {
      name: manifest.name,
      dir: entry.name,
      dependencies: nodeRuntimeDependencies(manifest),
    });
  }
  const selected = new Map();
  const visit = (name) => {
    if (selected.has(name)) {
      return;
    }
    const pkg = packages.get(name);
    if (!pkg) {
      throw new Error(`缺少运行时工作区包：${name}`);
    }
    // 宿主条目的落点由组合根决定：宿主是 sidecar 的根（落点为空串），其余包落在 node_modules 下。
    // 这是「接缝具体化只在组合根」，不是「插件不得引用 host」——plugin-runtime 的暂存算法
    // 对包名一无所知，只认调用方给的 consumer。
    selected.set(
      name,
      Object.freeze({ name, dir: pkg.dir, ...(name === '@topos/host' ? { consumer: '' } : {}) }),
    );
    for (const [dependency, range] of Object.entries(pkg.dependencies)) {
      if (String(range).startsWith('workspace:')) {
        visit(dependency);
      }
    }
  };
  visit('@topos/host');
  return Object.freeze([...selected.values()]);
}

/**
 * 一个包要铺哪几样东西。
 *
 * `package.json` 与 `dist` 是所有包都要的（前者定位 `exports`，后者是代码本身）。
 * 其余几样按存在与否铺——插件包各自带 `prompts/`（提示词节），个别插件
 * 还带 `assets/`（随包的内置资产）。**少了它们不报错**：清单是空的，
 * 模型只会说自己没有那样东西。
 *
 * **`bin` 不在这张表上。** 这张表管的是 `node_modules/@topos/` 底下那些包，它们没有
 * 一个是壳会去执行的；宿主自己那份 `bin/`（壳执行的就是它）由 {@link stageSidecar}
 * 头几行单独原样拷过来，走的不是这条路。
 */
const PACKAGE_PARTS = Object.freeze(['package.json', 'dist', 'prompts', 'assets']);

/** 浏览器 surface 由独立插件目录分发；sidecar 只携带 Node 运行时代码。 */
function nodeRuntimePartFilter(partRoot, part) {
  if (part !== 'dist') {
    return undefined;
  }
  return (source) => {
    const relative = path.relative(partRoot, source);
    return relative !== 'surface-app' && !relative.startsWith(`surface-app${path.sep}`);
  };
}

export async function stageSidecar(target = SIDECAR_DIR, triple = hostTriple()) {
  const host = path.join(repoRoot, 'packages', 'topos-host');
  for (const one of SIDECAR_PACKAGES) {
    const needed = path.join(repoRoot, 'packages', one.dir, 'dist');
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
   * **宿主自己的 `prompts/` 也要拷**，且与 `dist` 同级——`HOST_PROMPTS_DIR` 回推的
   * 就是这一层。它在 `package.json` 的 `files` 里写着，但铺 sidecar 的时候一直没拷，
   * 而源码里那句预言成真了（实测装出来的包）：模型又开始自称"AI 助手"。**不报错。**
   *
   * 这里曾经还铺宿主内嵌的旧插件目录。那条路已整体退役；
   * 现在所有随发行物插件都只由独立 catalog 根携带，不再复制进 sidecar。
   */
  await copy(path.join(host, 'prompts'), 'prompts');
  /*
   * **宿主之外的每一个 workspace 包都铺进 `node_modules/@topos/`**，按同一份清单。
   *
   * 每份铺 `package.json`（`exports` 定位）+ `dist`（代码本身）+ 存在的话再铺
   * `prompts/` 与 `assets/`——那两样必须与 `dist` 同级，各包里回推路径的常量
   * （`BUILTIN_PROMPTS_DIR` / `BUILTIN_ASSETS_DIR` / 各插件的 `*_PROMPTS_DIR`）
   * 算的就是这一层。
   *
   * **少一份的后果分两档，都难查**：少 `dist` 或 `package.json`，Node 在加载宿主
   * 入口那一刻就 `ERR_MODULE_NOT_FOUND` / `ERR_PACKAGE_PATH_NOT_EXPORTED`
   * （`@topos/doctor` 就是照着 koffi 那次的教训补进来的）；少 `prompts/` 或
   * `assets/`，**一个字都不报**——清单是空的，模型只会说自己没有那样东西。
   */
  for (const one of SIDECAR_PACKAGES) {
    if (one.name === '@topos/host') {
      continue;
    }
    const from = path.join(repoRoot, 'packages', one.dir);
    const into = path.join('node_modules', ...one.name.split('/'));
    for (const part of PACKAGE_PARTS) {
      const partRoot = path.join(from, part);
      if (await exists(partRoot)) {
        await cp(partRoot, path.join(target, into, part), {
          recursive: true,
          dereference: true,
          filter: nodeRuntimePartFilter(partRoot, part),
        });
      }
    }
  }
  await stageExternalRuntimeDependencies({
    copy,
    repoRoot,
    packages: SIDECAR_PACKAGES,
    target: dependencyTargetOf(triple),
    // 受限令牌启动器只服务 Windows，而它的清单没有声明 `os`，按可选依赖的平台判定挡不住它。
    // 只在非 Windows 目标上排除：Windows 目标仍由图遍历补齐它的依赖闭包，
    // `stageWindowsLauncher` 再逐环断言并补铺目标平台的原生包。
    exclude: platformOfTriple(triple) === 'win32' ? [] : [WINDOWS_ACL_PACKAGE],
  });
  await stageWindowsLauncher(copy, triple);
  return target;
}

/**
 * 把 Node 本体放成 Tauri 要的那个名字。
 *
 * 用**当前正在跑的这个** Node（`process.execPath`）：它与用来跑测试、跑构建的
 * 是同一个，版本对不上这件事就不可能悄悄发生。交叉打包时由调用方换掉。
 */
/**
 * 目标三元组要哪一种可执行格式。
 *
 * 判据取**文件魔数**，不取文件名或后缀：`.exe` 是我们自己拼上去的（`sidecarBinaryName`），
 * 它永远"对"，而里面装的是什么它一个字都不知道。
 */
const BINARY_FORMATS = Object.freeze({
  windows: { label: 'Windows 的 PE', magic: [[0x4d, 0x5a]] },
  darwin: {
    label: 'macOS 的 Mach-O',
    // 依次是 64 位小端、64 位大端、以及 universal（多架构合并）那一种。
    magic: [
      [0xcf, 0xfa, 0xed, 0xfe],
      [0xfe, 0xed, 0xfa, 0xcf],
      [0xca, 0xfe, 0xba, 0xbe],
    ],
  },
  linux: { label: 'Linux 的 ELF', magic: [[0x7f, 0x45, 0x4c, 0x46]] },
});

function formatOf(triple) {
  if (triple.includes('windows')) {
    return BINARY_FORMATS.windows;
  }
  return triple.includes('darwin') ? BINARY_FORMATS.darwin : BINARY_FORMATS.linux;
}

/**
 * 这份 Node **是不是目标平台的**。
 *
 * 实测撞到过：在 macOS 上打 Windows 包时忘了给 `TOPOS_NODE_BINARY`，一个 Mach-O 的
 * arm64 二进制被拷成 `topos-host-x86_64-pc-windows-msvc.exe` 装进了安装包。用户装上
 * 之后 Windows 报「由于与 64 位版本的 Windows 不兼容，host 进程无法启动」——而这条链上
 * **此前没有任何一处会红**：包打得出来、体积正常、测试全绿，因为那些断言测的是
 * 「拷了哪个文件」，不是「拷进去的东西能不能在目标平台上跑」。
 *
 * koffi 那一份（`stageWindowsLauncher`）早就是当场抛的。Node 本体比它更要紧
 * ——koffi 错了是命令跑不了，Node 错了是 host 根本起不来——却一直只在注释里提醒。
 *
 * **认不出的格式一律拒**：这条路上放行的代价是一个装得上、起不来的包，
 * 而它到用户手里之前没有第二道关。
 */
async function assertNodeBinaryFormat(source, triple) {
  const want = formatOf(triple);
  const head = Buffer.alloc(4);
  const file = await open(source, 'r');
  try {
    await file.read(head, 0, 4, 0);
  } finally {
    await file.close();
  }
  const matched = want.magic.some((magic) => magic.every((byte, at) => head[at] === byte));
  if (!matched) {
    throw new Error(
      `目标 ${triple} 要一份${want.label}可执行文件，而 ${source} 不是` +
        `（开头四个字节是 ${[...head].map((byte) => byte.toString(16).padStart(2, '0')).join(' ')}）。` +
        '装进包里不会报错——包打得出来、装得上，只是 host 起不来，' +
        '用户看到的是「与该版本的 Windows 不兼容」这类与 topos 无关的系统提示。' +
        '交叉打包请用 TOPOS_NODE_BINARY 指向目标平台的 node 可执行文件。',
    );
  }
}

/**
 * 落点可注入，**是给用例用的**，生产路径一律走缺省。
 *
 * 不给这个口子的话，任何一条测 `stageNodeBinary` 的用例都在往真实的
 * `src-tauri/binaries/` 里写——而它正是 Tauri 构建要读的那个目录。实测撞到过：
 * 一条「三个平台各一条」的用例拿 4 字节的假二进制覆盖了本机那份真的 Node，
 * 跑完又在 `finally` 里删掉，于是 `cargo test` 当场报
 * `resource path 'binaries/topos-host-…' doesn't exist`——**而那次失败离肇事的
 * 那条用例隔着一整个包**，看起来像 Rust 那边坏了。
 */
export async function stageNodeBinary(
  triple = hostTriple(),
  source = process.execPath,
  dir = BINARIES_DIR,
) {
  await assertNodeBinaryFormat(source, triple);
  await mkdir(dir, { recursive: true });
  const target = path.join(dir, sidecarBinaryName(triple));
  await copyFile(source, target);
  await chmod(target, 0o755);
  return target;
}

/** 记一份构建现场：出问题时"这个包里装的是哪个 Node"要答得出来。 */
export async function writeStamp(triple, target = SIDECAR_DIR, nodeVersion = process.version) {
  await writeFile(
    path.join(target, 'sidecar.json'),
    `${JSON.stringify({ triple, node: nodeVersion, entry: 'bin/topos-host.mjs' }, null, 2)}\n`,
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

/** 自定义 Node 的二进制与版本必须成对提供，避免构建信息与包内文件互相矛盾。 */
export function nodeVersionForStamp(source = nodeBinarySource(), env = process.env) {
  const configuredBinary = env.TOPOS_NODE_BINARY?.trim();
  const customNode =
    Boolean(configuredBinary) || path.resolve(source) !== path.resolve(process.execPath);
  const configuredVersion = env.TOPOS_NODE_VERSION?.trim();
  if (customNode && !configuredVersion) {
    throw new Error(
      'TOPOS_NODE_BINARY 指向自定义 Node 时必须同时设置 TOPOS_NODE_VERSION，' +
        '否则 sidecar.json 无法如实记录包内运行时版本。',
    );
  }
  if (!customNode && configuredVersion) {
    throw new Error(
      'TOPOS_NODE_VERSION 只能与 TOPOS_NODE_BINARY 成对设置，' +
        '否则 sidecar.json 会与实际复制的 Node 二进制不一致。',
    );
  }
  return configuredVersion || process.version;
}

export async function buildSidecar(
  triple = hostTriple(),
  source = nodeBinarySource(),
  options = {},
) {
  const env = options.env ?? process.env;
  const sidecarDir = options.sidecarDir ?? SIDECAR_DIR;
  const pluginCatalogDir = options.pluginCatalogDir ?? PLUGIN_CATALOG_DIR;
  const binariesDir = options.binariesDir ?? BINARIES_DIR;
  const stage = options.stageSidecar ?? stageSidecar;
  const stageNode = options.stageNodeBinary ?? stageNodeBinary;
  const stageCatalog = options.stagePluginCatalog ?? stagePluginCatalog;
  const assertBinaries = options.assertNativeBinaries ?? assertNativeBinariesMatchTarget;
  const nodeVersion = nodeVersionForStamp(source, env);
  // 三元组要传下去：铺哪一份原生二进制由**目标**决定，不由这台机器决定。
  await stage(sidecarDir, triple);
  await stageCatalog(pluginCatalogDir, triple);
  const binary = await stageNode(triple, source, binariesDir);
  await writeStamp(triple, sidecarDir, nodeVersion);
  // 最后一道：整个发行目录里的原生二进制都按文件头核一遍目标格式与架构。
  // `binaries/` 只核本次放进去的那一件——那个目录里可能还留着别的三元组的旧料。
  const nativeTarget = dependencyTargetOf(triple);
  // catalog 已在摘要封存前完成目标整备，此处只处理不带 catalog 摘要的 sidecar。
  await selectNativeDependencies(sidecarDir, `${nativeTarget.os}-${nativeTarget.cpu}`);
  await assertBinaries([sidecarDir, pluginCatalogDir, binary], triple);
  return { sidecar: sidecarDir, pluginCatalog: pluginCatalogDir, binary };
}

const launched =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (launched) {
  const triple = process.argv[2] ?? hostTriple();
  const made = await buildSidecar(triple);
  process.stdout.write(`sidecar → ${made.sidecar}\nnode → ${made.binary}\n`);
}

/** 与外部依赖铺设使用相同声明，防止自动遍历把浏览器专用工作区包带进后台服务。 */
function nodeRuntimeDependencies(manifest) {
  const dependencies = manifest.dependencies ?? {};
  const names = manifest.topos?.runtimeDependencies;
  if (names === undefined) {
    return dependencies;
  }
  if (
    !Array.isArray(names) ||
    names.some((name) => typeof name !== 'string' || !Object.hasOwn(dependencies, name))
  ) {
    throw new TypeError(`${manifest.name} 的 topos.runtimeDependencies 必须只包含已声明的依赖。`);
  }
  return Object.fromEntries(names.map((name) => [name, dependencies[name]]));
}

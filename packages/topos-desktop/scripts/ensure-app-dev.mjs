/**
 * `tauri dev` 开跑之前要做的两件事：**重建 sidecar 依赖闭包与插件目录输入**，再起前端。
 *
 * ## 为什么必须重建
 *
 * 界面走 vite dev server，是热的；而**宿主跑的是盘上那份编译产物**
 * （`@topos/host/dist` + `@topos/core/dist`）。这个脚本原本只起前端，于是改了 core
 * 或 host 之后 `tauri dev` 一切正常——窗口起得来、界面是新的、按钮都在——只是新
 * 逻辑不在那儿。
 *
 * 实测就是这么现形的：`+` 号里新加的一档画出来了，点开却是空的，因为宿主还是旧的
 * 那份列表接口。**没有任何一处报错**，与本仓其它几处"安静的降级"同一类。
 *
 * 打包那一侧本来就是响的（`stageSidecar` 找不到 `dist` 直接抛，并说清"先 build 再打包"），
 * 只有 dev 这条是哑的。代价是每次起 dev 多几秒 tsc——比"为什么我的改动不生效"便宜得多。
 *
 * ## 陈旧链有**两跳**，补一跳等于没补
 *
 * `src-tauri/src/lib.rs` 的 `host_command` **优先用包里那一份**：它起的是
 * `sidecar/bin/topos-host.mjs`，也就是 `stageSidecar` 铺出来的那份**拷贝**，
 * 而不是 `packages/topos-host/dist`。完整的链是
 * `src → dist → sidecar/ 里的拷贝 → 应用起的那一份`。
 *
 * 这一条也是实测出来的：只补了 `dist` 那一跳之后，用户重新编译、重启，
 * **新功能照样不在**——应用起的是几小时前铺好的拷贝。同样不报错。
 *
 * ## 构建失败就不起前端
 *
 * 起了的话，用户看到的是一个跑着旧宿主的界面，而终端里那行编译错误早被 vite 的输出
 * 顶上去了。宁可什么都不起，让那行错误留在最后一屏。
 */
import { spawn } from 'node:child_process';
import { buildSidecar, hostTriple } from './build-sidecar.mjs';
import {
  bundleStep,
  createBuildCache,
  passthroughCache,
  rebuildRequested,
  runtimeStep,
} from './incremental-build.mjs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runtimeBuildArgs } from './prepare-bundle.mjs';

const DEV_PORT = 5173;

export function portListening(port, connect = net.connect) {
  return new Promise((resolve) => {
    const socket = connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => {
      socket.end();
      resolve(true);
    });
    socket.once('error', () => {
      resolve(false);
    });
  });
}

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 起一条子命令并等它收场。非零退出即抛——调用方据此决定要不要继续。 */
function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: desktopRoot, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`${[command, ...args].join(' ')} 以 ${String(code ?? 'null')} 退出`));
    });
  });
}

function startFrontend() {
  return run('pnpm', ['--filter', '@topos/app', 'dev']);
}

/**
 * 先构建、再起前端。两个副作用都由参数注入，**用例因此验得到顺序**——
 * 顺序反了（先起前端再构建）在真机上等于没建：宿主早就用旧 `dist` 起来了。
 */
export async function prepareDevRuntime(options = {}) {
  const exec = options.run ?? run;
  const stage = options.stage ?? buildSidecar;
  const front = options.startFrontend ?? startFrontend;
  const cache = options.cache ?? passthroughCache;
  // 与打包同一份参数：每个根带 `...`，连同工作区依赖闭包一起构建。
  const runtime = await cache.step(runtimeStep(() => exec('pnpm', runtimeBuildArgs())));
  // 铺包排在构建之后：反过来铺的是上一次那份 `dist`，与不铺没有区别。
  await cache.step(bundleStep(hostTriple(), runtime, () => stage()));
  await front();
}

export async function ensureAppDev() {
  /*
   * 构建与铺包按输入内容哈希复用：源码没变就不重建、不重铺；任何一项输入变了照样全量
   * （判据见 `incremental-build.mjs`）。`TOPOS_REBUILD=1 pnpm --filter topos-desktop dev`
   * 无条件重建。
   */
  const cache = createBuildCache({ force: rebuildRequested() });
  if (await portListening(DEV_PORT)) {
    // 前端已经在跑了（另一个终端里 `pnpm --filter @topos/app dev`），但**宿主照样要重建**：
    // 端口在不代表 `dist` 是新的，而这两件事此前被合成了一个判断。
    await prepareDevRuntime({ cache, startFrontend: async () => undefined });
    return;
  }
  await prepareDevRuntime({ cache });
}

const launched =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (launched) {
  try {
    await ensureAppDev();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}

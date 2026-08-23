import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execSync } from 'node:child_process';

import type { Connect, Plugin } from 'vite';

import { HOST_DISCOVERY_PATH, HOST_TICKET_PATH } from './src/host-endpoint.js';
import { onSidecarExit } from './src/host-watch.js';

interface HostHello {
  readonly port: number;
  readonly token: string;
}

export function toposHostPlugin(): Plugin {
  const state: { hello?: HostHello; child?: ChildProcess; stopping: boolean } = {
    stopping: false,
  };
  return {
    name: 'topos-host',
    apply: 'serve',
    async configureServer(server) {
      if (process.env.TAURI_ENV !== undefined) {
        return;
      }
      await bootSidecar(state);
      server.middlewares.use(discoveryMiddleware(() => state.hello));
      server.middlewares.use(ticketMiddleware(() => state.hello));
      const kill = (): void => {
        state.stopping = true;
        state.child?.kill();
      };
      server.httpServer?.once('close', kill);
      process.once('exit', kill);
    },
    transformIndexHtml(html) {
      if (state.hello === undefined) {
        return html;
      }
      /*
       * **只注端口。** 从前这里还注了长期令牌，于是它躺在 HTML 源码里——
       * 页面上任何一段脚本、任何一次"查看源代码"、任何一份崩溃转储都读得到，
       * 而它是控制面的全部权限。凭证改走 `HOST_TICKET_PATH` 现要现用。
       */
      const snippet = `<script>window.__TOPOS_PORT=${state.hello.port};</script>`;
      return html.replace('<head>', `<head>${snippet}`);
    },
  };
}

export function discoveryMiddleware(
  helloOf: () => HostHello | undefined,
): Connect.NextHandleFunction {
  return (request, response, next) => {
    const url = request.url ?? '';
    if (url !== HOST_DISCOVERY_PATH && url !== `${HOST_DISCOVERY_PATH}/`) {
      next();
      return;
    }
    response.setHeader('Content-Type', 'application/json');
    const hello = helloOf();
    /*
     * **端口是公开的，令牌不是。** 这条发现接口从前把 hello 整个原样吐出去，
     * 包括令牌——那等于开发服在 `http://127.0.0.1:5173` 上无条件派发控制面全权。
     */
    response.end(JSON.stringify(hello === undefined ? {} : { port: hello.port }));
  };
}

/**
 * 开发服这一侧的换票口。**长期令牌只在这个 Node 进程里**，页面拿到的永远是票据。
 *
 * 这条路本身不设门禁，与它在 Tauri 那侧的对应物（`invoke('mint_ticket')`）同级：
 * 能敲到它的就是这一页自己。它买到的是"页面上不驻留长期凭证"，**不是**"页面里的
 * 代码拿不到控制面"——后者需要一层真的隔离，本轮没做，裁决在 `plugin-surface.ts`。
 */
export function ticketMiddleware(helloOf: () => HostHello | undefined): Connect.NextHandleFunction {
  return (request, response, next) => {
    const url = request.url ?? '';
    if (url !== HOST_TICKET_PATH && url !== `${HOST_TICKET_PATH}/`) {
      next();
      return;
    }
    const hello = helloOf();
    if (hello === undefined) {
      response.statusCode = 503;
      response.end();
      return;
    }
    void mintTicket(hello).then(
      (ticket) => {
        response.setHeader('Content-Type', 'application/json');
        response.setHeader('Cache-Control', 'no-store');
        response.end(JSON.stringify({ ticket }));
      },
      (error: unknown) => {
        // sidecar 刚好在换票这一刻没了。**说出来**：静默 200 会让页面拿着空票去连。
        process.stderr.write(`[topos-host] 换握手票据失败：${String(error)}\n`);
        response.statusCode = 502;
        response.end();
      },
    );
  };
}

async function mintTicket(hello: HostHello): Promise<string> {
  const response = await fetch(`http://127.0.0.1:${hello.port}/ticket`, {
    headers: { 'x-topos-token': hello.token },
  });
  if (!response.ok) {
    throw new Error(`sidecar 回了 ${response.status}`);
  }
  const body = (await response.json()) as { ticket?: unknown };
  if (typeof body.ticket !== 'string' || body.ticket === '') {
    throw new Error('sidecar 没给出票据。');
  }
  return body.ticket;
}

async function bootSidecar(state: {
  hello?: HostHello;
  child?: ChildProcess;
  stopping: boolean;
}): Promise<void> {
  if (state.stopping) {
    return;
  }
  /*
   * 起不来时**必须把端点清掉**。
   *
   * 留着它的后果实测过：sidecar 崩了之后重启也崩，而 `state.hello` 还是上一条
   * 已死的 port/token。刷新页面拿到的是这份死凭证，WS 连不上、bridge 造不出来，
   * 于是界面**一个请求都不发**（连 `desktop.skin.list` 都没有），看起来像"主题
   * 功能没接线"。清掉之后 `/__topos-host` 返回空，界面走"没有宿主"那条明路。
   */
  const spawned = await spawnSidecar().catch((error: unknown) => {
    state.hello = undefined;
    process.stderr.write(`[topos-host] sidecar 起不来，界面将处于未连上状态：${String(error)}\n`);
    throw error;
  });
  state.hello = { port: spawned.port, token: spawned.token };
  state.child = spawned.child;
  spawned.child.on(
    'exit',
    onSidecarExit(
      () => state.stopping,
      () => {
        void bootSidecar(state).catch(() => undefined);
      },
    ),
  );
}

function spawnSidecar(): Promise<HostHello & { child: ChildProcess }> {
  const appRoot = path.dirname(fileURLToPath(import.meta.url));
  const hostRoot = path.resolve(appRoot, '../topos-host');
  ensureBuilt(hostRoot);
  /*
   * **不传数据根**。
   *
   * 它只有一处主人：`@topos/host` 的 `resolveStartup`
   * （`--home` > `TOPOS_HOME` > 引导文件 `~/.topos/home.json` > `~/.topos`）。
   * 这里曾经自己拼过一份 `TOPOS_HOME ?? ~/.topos` 再用 `--home` 传下去——
   * 那让它成了优先级最高的那一档，**把引导文件整层压掉**：用户用 `topos init`
   * 把数据根设在别处，命令行看得见三个会话，桌面端打开却是"任务 (0)"。
   *
   * 子进程默认继承 `process.env`，所以什么都不传恰恰是对的：`TOPOS_HOME` 照样
   * 传得下去，而引导文件那一层也活了过来。
   */
  const child = spawn(process.execPath, [path.join(hostRoot, 'bin/topos-host.mjs')], {
    cwd: hostRoot,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const stdout = child.stdout;
  if (stdout === null) {
    child.kill();
    return Promise.reject(new Error('宿主没有 stdout。'));
  }
  const lines = createInterface({ input: stdout });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('等待宿主 hello 超时。'));
    }, 15_000);
    lines.once('line', (line) => {
      clearTimeout(timer);
      try {
        const parsed = JSON.parse(line) as HostHello;
        resolve({ port: parsed.port, token: parsed.token, child });
      } catch (error) {
        child.kill();
        reject(error);
      }
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    // hello 之前就退出：崩在 import 期正是这一种。不接住就得干等 15 秒超时。
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`宿主在报出 hello 之前就退出了（code=${String(code)}）。`));
    });
  });
}

function ensureBuilt(hostRoot: string): void {
  if (importable(path.join(hostRoot, 'dist/main.js'))) {
    return;
  }
  const repoRoot = path.resolve(hostRoot, '../..');
  execSync('pnpm -F @topos/core build && pnpm -F @topos/host build', {
    cwd: repoRoot,
    stdio: 'inherit',
  });
}

/**
 * 判据是"**能不能真被 import**"，不是"文件在不在"。
 *
 * 花了两小时的实测事故：`packages/topos-core/dist/node/deploy.js` 是某次改名改到
 * 一半时编出来的，从 `../tools/registry.js` 再导出一个那边已经没有的名字。文件全在，
 * `existsSync` 全过，而 sidecar 每次起都崩在 import 期：
 *
 *     SyntaxError: The requested module '../tools/registry.js'
 *       does not provide an export named 'COMMAND_TOOL_NAMES'
 *
 * 后果不是"报个错"，而是界面上**任何写操作静默失败**——传了主题图，界面立刻生效，
 * 刷新之后全没了。多包工作区里这类半成品产物是常态（一个包在编、另一个引它）。
 *
 * `dist/main.js` 只导出、没有顶层副作用，所以探一次 import 就是几百毫秒的事。
 */
function importable(entry: string): boolean {
  if (!existsSync(entry)) {
    return false;
  }
  const probe = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(entry).href)});`],
    { stdio: 'pipe' },
  );
  if (probe.status === 0) {
    return true;
  }
  process.stderr.write(`[topos-host] ${entry} 起不来，重新构建：\n${String(probe.stderr)}\n`);
  return false;
}

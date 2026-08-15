import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

import type { Connect, Plugin } from 'vite';

import { HOST_DISCOVERY_PATH } from './src/host-endpoint.js';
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
      const snippet = `<script>window.__TOPOS_PORT=${state.hello.port};window.__TOPOS_TOKEN=${JSON.stringify(state.hello.token)};</script>`;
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
    response.end(JSON.stringify(helloOf() ?? {}));
  };
}

async function bootSidecar(state: {
  hello?: HostHello;
  child?: ChildProcess;
  stopping: boolean;
}): Promise<void> {
  if (state.stopping) {
    return;
  }
  const spawned = await spawnSidecar();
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
  });
}

function ensureBuilt(hostRoot: string): void {
  if (existsSync(path.join(hostRoot, 'dist/main.js'))) {
    return;
  }
  const repoRoot = path.resolve(hostRoot, '../..');
  execSync('pnpm -F @topos/core build && pnpm -F @topos/host build', {
    cwd: repoRoot,
    stdio: 'inherit',
  });
}

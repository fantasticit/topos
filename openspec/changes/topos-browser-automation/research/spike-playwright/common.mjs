// 探针公共部分：选择 playwright-core 版本、起本机静态页、查进程与前台应用。
//
// 复跑方法（不往仓库加依赖，探针目录自己装一份最新版）：
//   export SPIKE_ROOT=<任意临时目录>          # 放 node_modules 与临时 profile
//   (cd "$SPIKE_ROOT" && npm init -y && npm install playwright-core@latest)
//   PW=latest node <本目录>/p1-pipe.mjs       # 用 SPIKE_ROOT 里装的最新版
//   PW=repo   node <本目录>/p1-pipe.mjs       # 用仓库 node_modules/.pnpm 里的 1.62.1
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

function resolveSpikeRoot() {
  if (process.env.SPIKE_ROOT) {
    return path.resolve(process.env.SPIKE_ROOT);
  }
  const sibling = path.resolve(here, '..');
  if (fs.existsSync(path.join(sibling, 'node_modules', 'playwright-core'))) {
    return sibling;
  }
  throw new Error('请先设置 SPIKE_ROOT（放 node_modules 与临时 profile 的临时目录）');
}

function findRepoPlaywright() {
  if (process.env.PW_REPO_DIR) {
    return process.env.PW_REPO_DIR;
  }
  const tail = path.join(
    'node_modules',
    '.pnpm',
    'playwright-core@1.62.1',
    'node_modules',
    'playwright-core',
  );
  for (let dir = here; dir !== path.dirname(dir); dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, tail))) {
      return path.join(dir, tail);
    }
  }
  throw new Error('找不到仓库里的 playwright-core@1.62.1，请用 PW_REPO_DIR 指定');
}

export const SPIKE_ROOT = resolveSpikeRoot();
export const CHROME =
  process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export function loadPw() {
  const require = createRequire(path.join(SPIKE_ROOT, 'package.json'));
  const dir =
    process.env.PW === 'repo'
      ? findRepoPlaywright()
      : path.dirname(require.resolve('playwright-core/package.json'));
  const pw = require(dir);
  const { version } = require(path.join(dir, 'package.json'));
  return { chromium: pw.chromium, version, dir };
}

/** 每个探针一份独立 profile；fresh 为真时先清空。只会删 SPIKE_ROOT/profiles 之下的目录。 */
export function profileDir(name, { fresh = true } = {}) {
  const base = path.join(SPIKE_ROOT, 'profiles');
  const dir = path.join(base, name);
  if (!dir.startsWith(base + path.sep)) {
    throw new Error('profile 目录越界');
  }
  if (fresh) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function sh(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    return `${error.stdout || ''}${error.stderr || ''}`;
  }
}

/** 只按 --user-data-dir 精确匹配，绝不会碰到用户日常的 Chrome。 */
export function chromeProcs(userDataDir) {
  const out = sh('ps', ['-axww', '-o', 'pid=,ppid=,command=']);
  return out
    .split('\n')
    .filter((line) => line.includes(`--user-data-dir=${userDataDir}`))
    .map((line) => {
      const m = line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/);
      return { pid: Number(m[1]), ppid: Number(m[2]), command: m[3] };
    });
}

export function mainProc(userDataDir) {
  return chromeProcs(userDataDir).find((p) => !p.command.includes('--type='));
}

export function listeningPorts(pids) {
  if (pids.length === 0) {
    return '';
  }
  return sh('lsof', ['-nP', '-a', '-iTCP', '-sTCP:LISTEN', '-p', pids.join(',')]).trim();
}

export function openFds(pid) {
  return sh('lsof', ['-nP', '-a', '-p', String(pid), '-d', '0-4']).trim();
}

/** 解析 lsappinfo 的输出（首行是带引号的应用名，后面有一行 pid = N），得到「名字, pid」。 */
export function parseFront(text) {
  const name = text.match(/^"([^"]*)"/)?.[1] || '?';
  const pid = text.match(/pid = (\d+)/)?.[1] || '?';
  return `${name}, ${pid}`;
}

export const FRONT_COMMAND = 'lsappinfo info "$(lsappinfo front)"';

/** 前台应用的名字与 pid。lsappinfo 不需要辅助功能权限。 */
export function frontmost() {
  return parseFront(sh('sh', ['-c', FRONT_COMMAND]));
}

/** Chrome 路径里有空格，所以只取以 -- 开头的片段。 */
export function argsOf(command) {
  const i = command.indexOf(' --');
  if (i < 0) {
    return [];
  }
  return command
    .slice(i + 1)
    .split(/ (?=--)/)
    .map((a) => a.trim());
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 轮询到该 profile 的进程全部退出，返回耗时；超时返回 -1。 */
export async function waitGone(userDataDir, timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (chromeProcs(userDataDir).length === 0) {
      return Date.now() - t0;
    }
    await sleep(50);
  }
  return -1;
}

function signalAll(userDataDir, signal) {
  for (const p of chromeProcs(userDataDir)) {
    try {
      process.kill(p.pid, signal);
    } catch {
      // 进程已经不在
    }
  }
}

/** 兜底清场：只杀本探针 profile 的进程。返回用到的手段。 */
export async function ensureGone(userDataDir) {
  if (chromeProcs(userDataDir).length === 0) {
    return 'clean';
  }
  signalAll(userDataDir, 'SIGTERM');
  if ((await waitGone(userDataDir, 8000)) >= 0) {
    return 'SIGTERM';
  }
  signalAll(userDataDir, 'SIGKILL');
  await waitGone(userDataDir, 3000);
  return 'SIGKILL';
}

/**
 * 本机静态页。同一份服务用 127.0.0.1 与 localhost 两个主机名访问，
 * 两者互为跨站，Chrome 会给 iframe 单独开渲染进程。
 */
export async function startServer(routes) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const handler = routes[url.pathname];
    if (!handler) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    const r = typeof handler === 'function' ? handler(req, url) : { body: handler };
    res.writeHead(r.status || 200, {
      'content-type': 'text/html; charset=utf-8',
      ...r.headers,
    });
    res.end(r.body || '');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    port,
    a: `http://127.0.0.1:${port}`,
    b: `http://localhost:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

export function log(title, value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  process.stdout.write(`\n### ${title}\n${text}\n`);
}

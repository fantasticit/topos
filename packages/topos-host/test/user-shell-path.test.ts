/**
 * **GUI 启动的后台服务要拿回用户终端里的 `PATH`。**
 *
 * launchd 交给 `.app` 的是 `/usr/bin:/bin:/usr/sbin:/sbin`，nvm、Homebrew、用户自己的
 * `~/.local/bin` 都写在 shell 启动文件里，于是模型看到的是「npm 未找到」，而用户的
 * 终端里明明有。判据落在结果上：**回填之后环境表里的 `PATH` 长什么样**。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createNodeProcessRunner } from '@topos/core/deploy';
import { afterEach, describe, expect, it } from 'vitest';

import type { ProcessRunRequest, ProcessRunResult } from '@topos/core';

import {
  hydrateUserShellPath,
  mergeShellPath,
  startShellPathHydration,
} from '@/user-shell-path.js';

const LAUNCHD_PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
const USER_PATH = '/Users/me/.nvm/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin';

function exited(stdout: string): ProcessRunResult {
  return { exitCode: 0, stdout, stderr: '', timedOut: false, outputTruncated: false };
}

/** 假壳：把 argv 记下来，并按真壳的方式把命令里那对标记包着 `PATH` 打回去。 */
function shellPrinting(
  printed: string,
  noise = '',
): {
  readonly requests: ProcessRunRequest[];
  readonly run: (request: ProcessRunRequest) => Promise<ProcessRunResult>;
} {
  const requests: ProcessRunRequest[] = [];
  return {
    requests,
    run: (request) => {
      requests.push(request);
      const marker = /__TOPOS_PATH_[^']+/.exec(request.argv.at(-1) ?? '')?.[0] ?? '';
      return Promise.resolve(exited(`${noise}${marker}${printed}\n${marker}${noise}`));
    },
  };
}

function hostEnv(extra: Record<string, string> = {}): Record<string, string | undefined> {
  return { PATH: LAUNCHD_PATH, SHELL: '/bin/zsh', ...extra };
}

describe('合并 PATH', () => {
  it('launchd 那份最小表：用户的次序整段排到前面', () => {
    expect(mergeShellPath(LAUNCHD_PATH, USER_PATH)).toBe(USER_PATH);
  });

  it('从激活了虚拟环境的终端启动时，那一段继续排在最前', () => {
    expect(mergeShellPath(`/project/.venv/bin:${LAUNCHD_PATH}`, USER_PATH)).toBe(
      `/project/.venv/bin:${USER_PATH}`,
    );
  });

  it('相对路径不进表：一段要靠 cwd 才说得清的 PATH 等于让工作目录决定执行谁', () => {
    expect(mergeShellPath(LAUNCHD_PATH, `.:bin:${USER_PATH}`)).toBe(USER_PATH);
  });
});

describe('回填', () => {
  it('把用户 shell 的 PATH 写回同一张环境表', async () => {
    const env = hostEnv();
    await hydrateUserShellPath({
      platform: 'darwin',
      env,
      homeDir: '/Users/me',
      runner: shellPrinting(USER_PATH),
    });
    expect(env.PATH).toBe(USER_PATH);
  });

  it('用交互加登录模式启动：nvm 这类配置只写在 rc 文件里，只带登录标志读不到', async () => {
    const shell = shellPrinting(USER_PATH);
    await hydrateUserShellPath({
      platform: 'darwin',
      env: hostEnv(),
      homeDir: '/Users/me',
      runner: shell,
    });
    const [request] = shell.requests;
    expect(request?.argv.slice(0, 2)).toEqual(['/bin/zsh', '-ilc']);
    expect(request?.detached).toBe(true);
    expect(request?.cwd).toBe('/Users/me');
  });

  it('子 shell 不继承当前 PATH，也拿不到凭证与自家配置', async () => {
    const shell = shellPrinting(USER_PATH);
    await hydrateUserShellPath({
      platform: 'darwin',
      env: hostEnv({
        PATH: `/project/.venv/bin:${LAUNCHD_PATH}`,
        TOPOS_MODEL_API_KEY: 'x',
        TOPOS_HOME: '/h',
        GITHUB_TOKEN: 'x',
        LANG: 'zh_CN.UTF-8',
      }),
      homeDir: '/Users/me',
      runner: shell,
    });
    const env = shell.requests[0]?.env ?? {};
    expect(Object.keys(env).sort()).toEqual(['LANG', 'PATH', 'SHELL']);
    expect(env['PATH']).not.toContain('.venv');
  });

  it('启动文件打印的横幅不混进 PATH', async () => {
    const env = hostEnv();
    await hydrateUserShellPath({
      platform: 'darwin',
      env,
      homeDir: '/Users/me',
      runner: shellPrinting(USER_PATH, 'Welcome back:/not/a/path\n'),
    });
    expect(env.PATH).toBe(USER_PATH);
  });

  it.each([
    { name: '超时', result: { ...exited(''), timedOut: true } },
    { name: '起不来', result: { ...exited(''), exitCode: null, spawnError: 'ENOENT' } },
    { name: '输出里没有标记', result: exited(`${USER_PATH}\n`) },
  ])('$name 时 PATH 保持原样，并留一行痕', async ({ result }) => {
    const env = hostEnv();
    const lines: string[] = [];
    await hydrateUserShellPath({
      platform: 'darwin',
      env,
      homeDir: '/Users/me',
      runner: { run: () => Promise.resolve(result) },
      report: (line) => lines.push(line),
    });
    expect(env.PATH).toBe(LAUNCHD_PATH);
    expect(lines).toHaveLength(1);
  });

  it('Windows 上不跑：那里的 GUI 应用本来就拿得到用户 PATH', async () => {
    const shell = shellPrinting(USER_PATH);
    await hydrateUserShellPath({
      platform: 'win32',
      env: hostEnv(),
      homeDir: 'C:\\Users\\me',
      runner: shell,
    });
    expect(shell.requests).toEqual([]);
  });

  it('壳的落点说不清时不猜', async () => {
    const shell = shellPrinting(USER_PATH);
    const lines: string[] = [];
    await hydrateUserShellPath({
      platform: 'darwin',
      env: hostEnv({ SHELL: 'zsh' }),
      homeDir: '/Users/me',
      runner: shell,
      report: (line) => lines.push(line),
    });
    expect(shell.requests).toEqual([]);
    expect(lines).toHaveLength(1);
  });
});

describe('启动时序', () => {
  it('后台服务就绪之后才跑，不占启动路径', async () => {
    const shell = shellPrinting(USER_PATH);
    const env = hostEnv();
    let ready = (): void => undefined;
    const starting = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const done = startShellPathHydration({
      ready: starting,
      platform: 'darwin',
      env,
      homeDir: '/Users/me',
      runner: shell,
    });
    await Promise.resolve();
    expect(shell.requests).toEqual([]);
    ready();
    await done.settled;
    expect(env.PATH).toBe(USER_PATH);
  });

  it('后台服务没起来就不跑', async () => {
    const shell = shellPrinting(USER_PATH);
    const done = startShellPathHydration({
      ready: Promise.reject(new Error('端口被占')),
      platform: 'darwin',
      env: hostEnv(),
      homeDir: '/Users/me',
      runner: shell,
    });
    await done.settled;
    expect(shell.requests).toEqual([]);
  });

  it('进程要退出时中止：卡在启动文件里的 shell 不留下来', async () => {
    let signal: AbortSignal | undefined;
    let started = (): void => undefined;
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    const done = startShellPathHydration({
      ready: Promise.resolve(),
      platform: 'darwin',
      env: hostEnv(),
      homeDir: '/Users/me',
      runner: {
        run: (request) => {
          signal = request.signal;
          started();
          return new Promise((resolve) => {
            request.signal?.addEventListener('abort', () => {
              resolve({ ...exited(''), exitCode: null, signal: 'SIGKILL' });
            });
          });
        },
      },
    });
    await running;
    expect(signal?.aborted).toBe(false);
    done.cancel();
    await done.settled;
    expect(signal?.aborted).toBe(true);
  });
});

describe('真实子进程', () => {
  const made: string[] = [];
  afterEach(() => {
    for (const dir of made.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  /** 一个读得懂 `-ilc` 的最小壳：先打横幅，再把真命令交给 `/bin/sh`。 */
  function fakeShell(script: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-user-shell-'));
    made.push(dir);
    const file = path.join(dir, 'fake-shell');
    fs.writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    return file;
  }

  it.skipIf(process.platform === 'win32')(
    '启动文件把继承段甩到末尾时，激活的虚拟环境仍排最前',
    async () => {
      // 与 macOS 的 `path_helper` 同一个动作：先摆系统目录，继承来的那段排到后面。
      const shell = fakeShell(
        `echo banner\nPATH="/from/rc:/usr/bin:/bin:$PATH" exec /bin/sh -c "$2"`,
      );
      const env = hostEnv({ SHELL: shell, PATH: `/project/.venv/bin:${LAUNCHD_PATH}` });
      await hydrateUserShellPath({
        platform: process.platform,
        env,
        homeDir: os.tmpdir(),
        runner: createNodeProcessRunner(),
      });
      expect(env.PATH?.split(':').slice(0, 3)).toEqual([
        '/project/.venv/bin',
        '/from/rc',
        '/usr/bin',
      ]);
    },
  );
});

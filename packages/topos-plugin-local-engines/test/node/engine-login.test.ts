/**
 * 应用代跑登录：经登录请求启动程序；看到登录地址才算在等浏览器；退出码决定成败；取消与超时都
 * 结束进程并各自记下，平台拒绝原样抛出、不记成一次登录失败。程序一律是假进程。
 */
import { describe, expect, it, vi } from 'vitest';

import type {
  DuplexProcess,
  PluginProcessAccess,
  PluginProcessLaunch,
} from '@topos/plugin-node-api';

import {
  createEngineLogins,
  LOCAL_ENGINES_LOGIN_REQUEST,
  LOGIN_ARGS,
} from '@/node/engine-login.js';

interface FakeLogin {
  readonly launch: PluginProcessLaunch;
  say(text: string): void;
  exit(code: number | null): void;
}

function fakeAccess() {
  const launched: FakeLogin[] = [];
  const stops: number[] = [];
  const access: PluginProcessAccess = {
    async launch(options) {
      let resolve!: (exit: { code: number | null }) => void;
      const exited = new Promise<{ code: number | null }>((done) => {
        resolve = done;
      });
      launched.push({
        launch: options,
        say: (text) => options.stdout(new TextEncoder().encode(text)),
        exit: (code) => resolve({ code }),
      });
      const child: DuplexProcess = {
        exited,
        async write() {},
        end() {},
        async stop() {
          stops.push(launched.length);
          resolve({ code: null });
        },
      };
      return child;
    },
  };
  return { access, launched, stops };
}

/** 让进程退出的回调跑完（只排空微任务队列，不等墙钟）。 */
async function settled() {
  for (let index = 0; index < 5; index += 1) {
    await Promise.resolve();
  }
}

const environment = { HOME: '/home/fixture', PATH: '/usr/bin' };

describe('应用代跑登录', () => {
  it('经登录请求启动、参数与清单一致、联网；Codex 不带私有配置目录', async () => {
    const { access, launched } = fakeAccess();
    const logins = createEngineLogins({ processes: access, environment });

    await logins.start('codex');

    const launch = launched[0]!.launch;
    expect(launch).toMatchObject({
      requestId: LOCAL_ENGINES_LOGIN_REQUEST,
      executableId: 'codex',
      args: LOGIN_ARGS.codex,
      network: true,
      inheritEnvKeys: ['PATH', 'HOME'],
    });
    expect(launch.literalEnv).toBeUndefined();
  });

  it('输出登录地址之前是启动中，之后才是等待登录；退出码 0 即成功', async () => {
    const { access, launched } = fakeAccess();
    const logins = createEngineLogins({ processes: access, environment });

    await expect(logins.start('claude')).resolves.toEqual({ phase: 'starting' });
    launched[0]!.say('Opening browser…\n');
    expect(logins.status('claude').phase).toBe('starting');
    launched[0]!.say('https://127.0.0.1/oauth?code=1\n');
    expect(logins.status('claude').phase).toBe('waiting');

    launched[0]!.exit(0);
    await vi.waitFor(() => expect(logins.status('claude').phase).toBe('succeeded'));
  });

  it('非 0 退出是失败，原因是程序最后一行输出', async () => {
    const { access, launched } = fakeAccess();
    const logins = createEngineLogins({ processes: access, environment });

    await logins.start('claude');
    launched[0]!.say('https://127.0.0.1/oauth\nOAuth error: access_denied\n');
    launched[0]!.exit(1);

    await vi.waitFor(() =>
      expect(logins.status('claude')).toEqual({
        phase: 'failed',
        detail: 'OAuth error: access_denied',
      }),
    );
  });

  it('取消：结束进程，记为已取消而不是失败', async () => {
    const { access, launched, stops } = fakeAccess();
    const logins = createEngineLogins({ processes: access, environment });

    await logins.start('codex');
    launched[0]!.say('https://127.0.0.1/\n');
    await logins.cancel('codex');

    expect(stops).toHaveLength(1);
    await vi.waitFor(() => expect(logins.status('codex').phase).toBe('cancelled'));
  });

  it('到时未完成：结束进程，记为超时', async () => {
    vi.useFakeTimers();
    try {
      const { access, launched, stops } = fakeAccess();
      const logins = createEngineLogins({ processes: access, environment, timeoutMs: 1000 });

      await logins.start('codex');
      launched[0]!.say('https://127.0.0.1/\n');
      await vi.advanceTimersByTimeAsync(1000);

      expect(stops).toHaveLength(1);
      await settled();
      expect(logins.status('codex').phase).toBe('timed-out');
    } finally {
      vi.useRealTimers();
    }
  });

  it('进行中再点一次不另起进程；结束后再点重新开始', async () => {
    const { access, launched } = fakeAccess();
    const logins = createEngineLogins({ processes: access, environment });

    await logins.start('codex');
    await logins.start('codex');
    expect(launched).toHaveLength(1);

    launched[0]!.exit(1);
    await vi.waitFor(() => expect(logins.status('codex').phase).toBe('failed'));
    await logins.start('codex');
    expect(launched).toHaveLength(2);
  });

  it('平台拒绝启动：原样抛出，不留下一次登录记录', async () => {
    const denied = Object.assign(new Error('平台拒绝启动'), { code: 'grant-missing-or-revoked' });
    const logins = createEngineLogins({
      processes: {
        async launch() {
          throw denied;
        },
      },
      environment,
    });

    await expect(logins.start('claude')).rejects.toBe(denied);
    expect(logins.status('claude').phase).toBe('idle');
  });
});

import { describe, expect, it } from 'vitest';

import type { DocKey, DocStore } from '@topos/core';
import type {
  DuplexProcess,
  PluginBackgroundServiceContext,
  PluginProcessLaunch,
} from '@topos/plugin-node-api';

import { readExternalConfig, recordExternalCheck, recordExternalSuccess } from '@/config.js';
import { engineCheckProfile, externalEngineOf } from '@/engine/engines.js';
import {
  createExternalProfileCheckContributions,
  EXTERNAL_PROFILE_CHECK_METHOD,
  LOCAL_ENGINES_CHECK_REQUEST,
} from '@/node/profile-check-control.js';

/** Claude Code 引擎的合成档案：检查结论按引擎落盘。 */
const CLAUDE = engineCheckProfile(externalEngineOf('claude-cli')!);

function memoryDocs(): DocStore {
  const values = new Map<string, string>();
  return {
    read: async (key) => values.get(key as string) ?? null,
    write: async (key, contents) => void values.set(key as string, contents),
    exists: async (key) => values.has(key as string),
    delete: async (key) => values.delete(key as string),
    list: async () => [...values.keys()] as DocKey[],
    runExclusive: async (_key, task) => task(),
  };
}

function serializedDocs() {
  const base = memoryDocs();
  let tail = Promise.resolve();
  let nextGate:
    | {
        readonly entered: () => void;
        readonly wait: Promise<void>;
      }
    | undefined;
  return {
    docs: {
      ...base,
      runExclusive: async <T>(_key: string, task: () => Promise<T>): Promise<T> => {
        const previous = tail;
        let unlock!: () => void;
        tail = new Promise<void>((resolve) => {
          unlock = resolve;
        });
        await previous;
        const gate = nextGate;
        nextGate = undefined;
        try {
          if (gate !== undefined) {
            gate.entered();
            await gate.wait;
          }
          return await task();
        } finally {
          unlock();
        }
      },
    } satisfies DocStore,
    holdNext() {
      let entered!: () => void;
      let release!: () => void;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const wait = new Promise<void>((resolve) => {
        release = resolve;
      });
      nextGate = { entered, wait };
      return { started, release };
    },
  };
}

function exitedProcess(code = 0): DuplexProcess {
  const methods = {
    async write() {},
    end() {},
    async stop() {},
  };
  return Object.assign(Object.create(methods) as DuplexProcess, {
    exited: Promise.resolve({ code }),
  });
}

function contextOf(
  docs: DocStore,
  launch: (options: PluginProcessLaunch) => Promise<DuplexProcess>,
): PluginBackgroundServiceContext {
  return {
    home: '/tmp/topos-local-engines-check',
    environment: {},
    runtime: { docs } as NonNullable<PluginBackgroundServiceContext['runtime']>,
    processes: { launch },
  };
}

/** 本机 Claude Code 的替身：报版本、在帮助里列出本插件实际要用的参数、报登录状态。 */
function claudeLaunch(
  options: PluginProcessLaunch,
  version = '2.1.0',
  auth = '{"loggedIn":true}',
): Promise<DuplexProcess> {
  const help =
    '--print --output-format --include-partial-messages --verbose --permission-mode --permission-prompts --resume --model --effort';
  let text = help;
  if (options.args.includes('--version')) {
    text = version;
  } else if (options.args.includes('auth')) {
    text = auth;
  }
  options.stdout(new TextEncoder().encode(text));
  return Promise.resolve(exitedProcess());
}

const check = (contributions: ReturnType<typeof createExternalProfileCheckContributions>) =>
  contributions.control.handle({ home: '/tmp' }, EXTERNAL_PROFILE_CHECK_METHOD, {
    id: CLAUDE.id,
  });

describe('本机引擎检查 owner control', () => {
  it('直接调用 handle 时拒绝未声明的方法', async () => {
    const contributions = createExternalProfileCheckContributions();

    await expect(
      contributions.control.handle({ home: '/tmp' }, 'local-engines.list', {}),
    ).rejects.toThrow('不支持的外部 Agent 控制方法');
  });

  it('检查结果由 owner control 持久化，随后配置读取仍能看到同一份证据', async () => {
    const docs = memoryDocs();
    const contributions = createExternalProfileCheckContributions();
    const handle = await contributions.background.start(contextOf(docs, claudeLaunch));

    try {
      const checked = await check(contributions);
      expect(checked).toMatchObject({ profileId: CLAUDE.id, state: 'ready', version: '2.1.0' });
      expect((await readExternalConfig(docs)).checks).toEqual([checked]);
    } finally {
      await handle.close();
    }
  });

  it('经检查请求启动声明过的可执行文件，且 owner 只看到声明允许的环境键', async () => {
    const docs = memoryDocs();
    const launches: PluginProcessLaunch[] = [];
    const contributions = createExternalProfileCheckContributions();
    const handle = await contributions.background.start({
      ...contextOf(docs, async (options) => {
        launches.push(options);
        return claudeLaunch(options);
      }),
      environment: { PATH: '/usr/bin', TOPOS_SECRET: 'must-not-leak' },
    });

    try {
      await check(contributions);
      expect(
        launches.map(({ requestId, executableId, inheritEnvKeys, args }) => ({
          requestId,
          executableId,
          inheritEnvKeys,
          args,
        })),
      ).toEqual([
        {
          requestId: LOCAL_ENGINES_CHECK_REQUEST,
          executableId: 'claude',
          inheritEnvKeys: ['PATH'],
          args: ['--version'],
        },
        {
          requestId: LOCAL_ENGINES_CHECK_REQUEST,
          executableId: 'claude',
          inheritEnvKeys: ['PATH'],
          args: ['--help'],
        },
        {
          requestId: LOCAL_ENGINES_CHECK_REQUEST,
          executableId: 'claude',
          inheritEnvKeys: ['PATH'],
          args: ['auth', 'status', '--json'],
        },
      ]);
    } finally {
      await handle.close();
    }
  });

  it('未知认证探测不撤销同一程序已有的执行成功证据', async () => {
    const docs = memoryDocs();
    await recordExternalCheck(
      docs,
      {
        profileId: CLAUDE.id,
        state: 'auth-unknown',
        version: '2.1.0',
        checkedAt: 1,
        guideUrl: 'http://127.0.0.1',
      },
      CLAUDE,
    );
    await recordExternalSuccess(docs, CLAUDE, 2);
    const contributions = createExternalProfileCheckContributions();
    const handle = await contributions.background.start(
      contextOf(docs, (options) => claudeLaunch(options, '2.1.0', '')),
    );

    try {
      const checked = await check(contributions);
      expect(checked).toMatchObject({ state: 'ready', evidence: 'execution', successfulAt: 2 });
      expect((await readExternalConfig(docs)).checks).toEqual([checked]);
    } finally {
      await handle.close();
    }
  });

  it('宿主未提供受监管进程能力时明确拒绝且不写入假结论', async () => {
    const docs = memoryDocs();
    const contributions = createExternalProfileCheckContributions();
    const handle = await contributions.background.start({
      home: '/tmp/topos-local-engines-check',
      runtime: { docs } as NonNullable<PluginBackgroundServiceContext['runtime']>,
    });

    try {
      await expect(check(contributions)).rejects.toThrow('受监管的进程能力');
      expect((await readExternalConfig(docs)).checks).toEqual([]);
    } finally {
      await handle.close();
    }
  });

  it('同一档案以后发检查为准，较早完成的旧调用不得覆盖结果', async () => {
    const docs = memoryDocs();
    let firstStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      firstStarted = resolve;
    });
    let releaseFirst!: () => void;
    let versionCalls = 0;
    const contributions = createExternalProfileCheckContributions();
    const handle = await contributions.background.start(
      contextOf(docs, async (options) => {
        if (!options.args.includes('--version')) {
          return claudeLaunch(options);
        }
        versionCalls += 1;
        if (versionCalls > 1) {
          return claudeLaunch(options, '2.1.1');
        }
        firstStarted();
        let finish!: (value: { code: number }) => void;
        const exited = new Promise<{ code: number }>((resolve) => {
          finish = resolve;
        });
        releaseFirst = () => {
          options.stdout(new TextEncoder().encode('2.1.0'));
          finish({ code: 0 });
        };
        return {
          exited,
          async write() {},
          end() {},
          async stop() {
            releaseFirst();
          },
        };
      }),
    );

    try {
      const stale = check(contributions).then(
        (value) => ({ value, error: undefined }),
        (error: unknown) => ({ value: undefined, error }),
      );
      await started;
      const fresh = await check(contributions);
      releaseFirst();
      expect((await stale).error).toBeInstanceOf(Error);
      expect(fresh).toMatchObject({ version: '2.1.1' });
      expect((await readExternalConfig(docs)).checks).toEqual([fresh]);
    } finally {
      releaseFirst?.();
      await handle.close();
    }
  });

  it('关闭同步阻止后续启动并等待在途调用停止，返回后不再写入', async () => {
    const docs = memoryDocs();
    let attached!: () => void;
    const launched = new Promise<void>((resolve) => {
      attached = resolve;
    });
    let finish!: (value: { code: number | null; error?: string }) => void;
    let launchCount = 0;
    let stopCount = 0;
    const contributions = createExternalProfileCheckContributions();
    const handle = await contributions.background.start(
      contextOf(docs, async () => {
        launchCount += 1;
        const exited = new Promise<{ code: number | null; error?: string }>((resolve) => {
          finish = resolve;
        });
        return {
          get exited() {
            attached();
            return exited;
          },
          async write() {},
          end() {},
          async stop() {
            stopCount += 1;
            finish({ code: null, error: 'stopped' });
          },
        };
      }),
    );
    const checking = check(contributions).catch((error: unknown) => error);
    await launched;

    await handle.close();
    expect(await checking).toBeInstanceOf(Error);
    await expect(check(contributions)).rejects.toThrow('尚未启动');
    expect(launchCount).toBe(1);
    expect(stopCount).toBe(1);
    expect((await readExternalConfig(docs)).checks).toEqual([]);
  });

  it('进程回收失败时仍等待在途检查退出，再把关闭错误交给调用方', async () => {
    const docs = memoryDocs();
    let attached!: () => void;
    const launched = new Promise<void>((resolve) => {
      attached = resolve;
    });
    let stopped!: () => void;
    const stopping = new Promise<void>((resolve) => {
      stopped = resolve;
    });
    let finish!: (value: { code: number | null; error?: string }) => void;
    const exited = new Promise<{ code: number | null; error?: string }>((resolve) => {
      finish = resolve;
    });
    const contributions = createExternalProfileCheckContributions();
    const handle = await contributions.background.start(
      contextOf(docs, async () => ({
        get exited() {
          attached();
          return exited;
        },
        async write() {},
        end() {},
        async stop() {
          stopped();
          throw new Error('fixture stop failed');
        },
      })),
    );
    const checking = check(contributions).catch((error: unknown) => error);
    await launched;
    let closeSettled = false;
    const firstClose = handle.close();
    const secondClose = handle.close();
    expect(secondClose).toBe(firstClose);
    const closing = Promise.resolve(firstClose).finally(() => {
      closeSettled = true;
    });
    const closeOutcome = closing.then(
      () => undefined,
      (error: unknown) => error,
    );
    await stopping;
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(closeSettled).toBe(false);

    finish({ code: null, error: 'stopped' });
    expect(await closeOutcome).toMatchObject({ message: expect.stringContaining('进程回收失败') });
    expect(await checking).toBeInstanceOf(Error);
    expect((await readExternalConfig(docs)).checks).toEqual([]);
  });

  it('关闭后可从无进程能力重启为有进程能力，旧句柄迟到关闭不影响新实例', async () => {
    const docs = memoryDocs();
    const contributions = createExternalProfileCheckContributions();
    const oldHandle = await contributions.background.start({
      home: '/tmp/topos-local-engines-check',
      runtime: { docs } as NonNullable<PluginBackgroundServiceContext['runtime']>,
    });
    await oldHandle.close();
    const currentHandle = await contributions.background.start(contextOf(docs, claudeLaunch));

    try {
      await oldHandle.close();
      await expect(check(contributions)).resolves.toMatchObject({
        profileId: CLAUDE.id,
        version: '2.1.0',
      });
    } finally {
      await currentHandle.close();
    }
  });

  it('旧调用等待写锁时启动新检查，事务内序列闸拒绝旧结果落盘', async () => {
    const locked = serializedDocs();
    let version = 0;
    const contributions = createExternalProfileCheckContributions();
    const handle = await contributions.background.start(
      contextOf(locked.docs, (options) => {
        if (options.args.includes('--version')) {
          version += 1;
        }
        return claudeLaunch(options, `2.1.${version}`);
      }),
    );
    const gate = locked.holdNext();

    try {
      const stale = check(contributions).catch((error: unknown) => error);
      await gate.started;
      const fresh = check(contributions);
      gate.release();
      expect(await stale).toBeInstanceOf(Error);
      const checked = await fresh;
      expect(checked).toMatchObject({ version: '2.1.2' });
      expect((await readExternalConfig(locked.docs)).checks).toEqual([checked]);
    } finally {
      gate.release();
      await handle.close();
    }
  });

  it('关闭发生在旧结果等待写锁期间时，关闭返回后配置仍未写入', async () => {
    const locked = serializedDocs();
    const contributions = createExternalProfileCheckContributions();
    const handle = await contributions.background.start(contextOf(locked.docs, claudeLaunch));
    const gate = locked.holdNext();
    const checking = check(contributions).catch((error: unknown) => error);
    await gate.started;

    const closing = handle.close();
    gate.release();
    await closing;
    expect(await checking).toBeInstanceOf(Error);
    expect((await readExternalConfig(locked.docs)).checks).toEqual([]);
  });
});

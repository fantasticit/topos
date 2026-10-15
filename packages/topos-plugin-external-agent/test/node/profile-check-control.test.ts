import { describe, expect, it } from 'vitest';

import type { DocKey, DocStore } from '@topos/core';
import type {
  DuplexProcess,
  PluginBackgroundServiceContext,
  PluginProcessLaunch,
} from '@topos/plugin-node-api';

import {
  readExternalConfig,
  recordExternalCheck,
  recordExternalSuccess,
  upsertExternalProfile,
} from '@/config.js';
import { createExternalProfileCheckContributions } from '@/node/profile-check-control.js';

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
    home: '/tmp/topos-external-profile-check',
    environment: {},
    runtime: { docs } as NonNullable<PluginBackgroundServiceContext['runtime']>,
    processes: { launch },
  };
}

function geminiLaunch(options: PluginProcessLaunch, version = '0.9.1'): Promise<DuplexProcess> {
  options.stdout(
    new TextEncoder().encode(
      options.args.includes('--version')
        ? version
        : '--output-format --resume --approval-mode --skip-trust',
    ),
  );
  return Promise.resolve(exitedProcess());
}

describe('外部 Agent 档案检查 owner control', () => {
  it('直接调用 handle 时拒绝未声明的方法', async () => {
    const contributions = createExternalProfileCheckContributions();

    await expect(
      contributions.control.handle({ home: '/tmp' }, 'external-agent.list', {}),
    ).rejects.toThrow('不支持的外部 Agent 控制方法');
  });

  it('检查结果由 owner control 持久化，随后配置读取仍能看到同一份证据', async () => {
    const docs = memoryDocs();
    await upsertExternalProfile(docs, {
      id: 'gemini',
      name: 'Gemini',
      provider: 'gemini',
      command: 'gemini',
      enabled: true,
    });
    const contributions = createExternalProfileCheckContributions();
    const handle = await contributions.background.start(contextOf(docs, geminiLaunch));

    try {
      const checked = await contributions.control.handle({ home: '/tmp' }, 'external-agent.check', {
        id: 'gemini',
      });
      expect(checked).toMatchObject({
        profileId: 'gemini',
        state: 'auth-unknown',
        version: '0.9.1',
      });
      expect((await readExternalConfig(docs)).checks).toEqual([checked]);
    } finally {
      await handle.close();
    }
  });

  it('默认 agy 映射到声明 id，且 owner 只看到声明允许的环境键', async () => {
    const docs = memoryDocs();
    await upsertExternalProfile(docs, {
      id: 'antigravity',
      name: 'Antigravity',
      provider: 'antigravity',
      command: 'agy',
      enabled: true,
    });
    const launches: PluginProcessLaunch[] = [];
    const contributions = createExternalProfileCheckContributions();
    const handle = await contributions.background.start({
      ...contextOf(docs, async (options) => {
        launches.push(options);
        options.stdout(
          new TextEncoder().encode(
            options.args[0] === '--version'
              ? '1.2.3'
              : '--input-format --output-format --conversation --dangerously-skip-permissions',
          ),
        );
        return exitedProcess();
      }),
      environment: { PATH: '/usr/bin', TOPOS_SECRET: 'must-not-leak' },
    });

    try {
      await contributions.control.handle({ home: '/tmp' }, 'external-agent.check', {
        id: 'antigravity',
      });
      expect(
        launches.map(({ executableId, inheritEnvKeys, args }) => ({
          executableId,
          inheritEnvKeys,
          args,
        })),
      ).toEqual([
        { executableId: 'antigravity', inheritEnvKeys: ['PATH'], args: ['--version'] },
        { executableId: 'antigravity', inheritEnvKeys: ['PATH'], args: ['--help'] },
      ]);
    } finally {
      await handle.close();
    }
  });

  it('未知认证探测不撤销同一程序已有的执行成功证据', async () => {
    const docs = memoryDocs();
    const profile = {
      id: 'gemini',
      name: 'Gemini',
      provider: 'gemini' as const,
      command: 'gemini',
      enabled: true,
    };
    await upsertExternalProfile(docs, profile);
    await recordExternalCheck(
      docs,
      {
        profileId: profile.id,
        state: 'auth-unknown',
        version: '0.9.1',
        checkedAt: 1,
        guideUrl: 'http://127.0.0.1',
      },
      profile,
    );
    await recordExternalSuccess(docs, profile, 2);
    const contributions = createExternalProfileCheckContributions();
    const handle = await contributions.background.start(contextOf(docs, geminiLaunch));

    try {
      const checked = await contributions.control.handle({ home: '/tmp' }, 'external-agent.check', {
        id: profile.id,
      });
      expect(checked).toMatchObject({ state: 'ready', evidence: 'execution', successfulAt: 2 });
      expect((await readExternalConfig(docs)).checks).toEqual([checked]);
    } finally {
      await handle.close();
    }
  });

  it('检查中修改程序后拒绝旧结果，新配置仍可重新检查', async () => {
    const docs = memoryDocs();
    const profile = {
      id: 'gemini',
      name: 'Gemini',
      provider: 'gemini' as const,
      command: 'gemini',
      enabled: true,
    };
    await upsertExternalProfile(docs, profile);
    let started!: () => void;
    const inspecting = new Promise<void>((resolve) => {
      started = resolve;
    });
    let release!: () => void;
    const pending = new Promise<{ code: number }>((resolve) => {
      release = () => resolve({ code: 0 });
    });
    const contributions = createExternalProfileCheckContributions();
    const handle = await contributions.background.start(
      contextOf(docs, async (options) => {
        if (options.executableId === 'gemini' && options.args.includes('--help')) {
          started();
          options.stdout(new TextEncoder().encode('--output-format'));
          return {
            exited: pending,
            async write() {},
            end() {},
            async stop() {
              release();
            },
          };
        }
        return geminiLaunch(options);
      }),
    );

    try {
      const stale = contributions.control
        .handle({ home: '/tmp' }, 'external-agent.check', { id: profile.id })
        .then(
          (value) => ({ value, error: undefined }),
          (error: unknown) => ({ value: undefined, error }),
        );
      await inspecting;
      await upsertExternalProfile(docs, {
        ...profile,
        provider: 'claude',
        command: 'claude',
      });
      const fresh = await contributions.control.handle({ home: '/tmp' }, 'external-agent.check', {
        id: profile.id,
      });
      release();
      expect((await stale).error).toBeInstanceOf(Error);
      expect((await readExternalConfig(docs)).checks).toEqual([fresh]);
    } finally {
      release?.();
      await handle.close();
    }
  });

  it('宿主未提供受监管进程能力时明确拒绝且不写入假结论', async () => {
    const docs = memoryDocs();
    await upsertExternalProfile(docs, {
      id: 'gemini',
      name: 'Gemini',
      provider: 'gemini',
      command: 'gemini',
      enabled: true,
    });
    const contributions = createExternalProfileCheckContributions();
    const handle = await contributions.background.start({
      home: '/tmp/topos-external-profile-check',
      runtime: { docs } as NonNullable<PluginBackgroundServiceContext['runtime']>,
    });

    try {
      await expect(
        contributions.control.handle({ home: '/tmp' }, 'external-agent.check', { id: 'gemini' }),
      ).rejects.toThrow('受监管的进程能力');
      expect((await readExternalConfig(docs)).checks).toEqual([]);
    } finally {
      await handle.close();
    }
  });

  it('同一档案以后发检查为准，较早完成的旧调用不得覆盖结果', async () => {
    const docs = memoryDocs();
    await upsertExternalProfile(docs, {
      id: 'gemini',
      name: 'Gemini',
      provider: 'gemini',
      command: 'gemini',
      enabled: true,
    });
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
          return geminiLaunch(options);
        }
        versionCalls += 1;
        if (versionCalls > 1) {
          return geminiLaunch(options, '0.9.2');
        }
        firstStarted();
        let finish!: (value: { code: number }) => void;
        const exited = new Promise<{ code: number }>((resolve) => {
          finish = resolve;
        });
        releaseFirst = () => {
          options.stdout(new TextEncoder().encode('0.9.1'));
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
      const stale = contributions.control
        .handle({ home: '/tmp' }, 'external-agent.check', { id: 'gemini' })
        .then(
          (value) => ({ value, error: undefined }),
          (error: unknown) => ({ value: undefined, error }),
        );
      await started;
      const fresh = await contributions.control.handle({ home: '/tmp' }, 'external-agent.check', {
        id: 'gemini',
      });
      releaseFirst();
      expect((await stale).error).toBeInstanceOf(Error);
      expect(fresh).toMatchObject({ version: '0.9.2' });
      expect((await readExternalConfig(docs)).checks).toEqual([fresh]);
    } finally {
      releaseFirst?.();
      await handle.close();
    }
  });

  it('关闭同步阻止后续启动并等待在途调用停止，返回后不再写入', async () => {
    const docs = memoryDocs();
    await upsertExternalProfile(docs, {
      id: 'gemini',
      name: 'Gemini',
      provider: 'gemini',
      command: 'gemini',
      enabled: true,
    });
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
    const checking = contributions.control
      .handle({ home: '/tmp' }, 'external-agent.check', { id: 'gemini' })
      .catch((error: unknown) => error);
    await launched;

    await handle.close();
    expect(await checking).toBeInstanceOf(Error);
    await expect(
      contributions.control.handle({ home: '/tmp' }, 'external-agent.check', { id: 'gemini' }),
    ).rejects.toThrow('尚未启动');
    expect(launchCount).toBe(1);
    expect(stopCount).toBe(1);
    expect((await readExternalConfig(docs)).checks).toEqual([]);
  });

  it('进程回收失败时仍等待在途检查退出，再把关闭错误交给调用方', async () => {
    const docs = memoryDocs();
    await upsertExternalProfile(docs, {
      id: 'gemini',
      name: 'Gemini',
      provider: 'gemini',
      command: 'gemini',
      enabled: true,
    });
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
    const checking = contributions.control
      .handle({ home: '/tmp' }, 'external-agent.check', { id: 'gemini' })
      .catch((error: unknown) => error);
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
    await upsertExternalProfile(docs, {
      id: 'gemini',
      name: 'Gemini',
      provider: 'gemini',
      command: 'gemini',
      enabled: true,
    });
    const contributions = createExternalProfileCheckContributions();
    const oldHandle = await contributions.background.start({
      home: '/tmp/topos-external-profile-check',
      runtime: { docs } as NonNullable<PluginBackgroundServiceContext['runtime']>,
    });
    await oldHandle.close();
    const currentHandle = await contributions.background.start(contextOf(docs, geminiLaunch));

    try {
      await oldHandle.close();
      await expect(
        contributions.control.handle({ home: '/tmp' }, 'external-agent.check', { id: 'gemini' }),
      ).resolves.toMatchObject({ profileId: 'gemini', version: '0.9.1' });
    } finally {
      await currentHandle.close();
    }
  });

  it('旧调用等待写锁时启动新检查，事务内序列闸拒绝旧结果落盘', async () => {
    const locked = serializedDocs();
    await upsertExternalProfile(locked.docs, {
      id: 'gemini',
      name: 'Gemini',
      provider: 'gemini',
      command: 'gemini',
      enabled: true,
    });
    let version = 0;
    const contributions = createExternalProfileCheckContributions();
    const handle = await contributions.background.start(
      contextOf(locked.docs, (options) => {
        if (options.args.includes('--version')) {
          version += 1;
        }
        return geminiLaunch(options, `0.9.${version}`);
      }),
    );
    const gate = locked.holdNext();

    try {
      const stale = contributions.control
        .handle({ home: '/tmp' }, 'external-agent.check', { id: 'gemini' })
        .catch((error: unknown) => error);
      await gate.started;
      const fresh = contributions.control.handle({ home: '/tmp' }, 'external-agent.check', {
        id: 'gemini',
      });
      gate.release();
      expect(await stale).toBeInstanceOf(Error);
      const checked = await fresh;
      expect(checked).toMatchObject({ version: '0.9.2' });
      expect((await readExternalConfig(locked.docs)).checks).toEqual([checked]);
    } finally {
      gate.release();
      await handle.close();
    }
  });

  it('关闭发生在旧结果等待写锁期间时，关闭返回后配置仍未写入', async () => {
    const locked = serializedDocs();
    await upsertExternalProfile(locked.docs, {
      id: 'gemini',
      name: 'Gemini',
      provider: 'gemini',
      command: 'gemini',
      enabled: true,
    });
    const contributions = createExternalProfileCheckContributions();
    const handle = await contributions.background.start(contextOf(locked.docs, geminiLaunch));
    const gate = locked.holdNext();
    const checking = contributions.control
      .handle({ home: '/tmp' }, 'external-agent.check', { id: 'gemini' })
      .catch((error: unknown) => error);
    await gate.started;

    const closing = handle.close();
    gate.release();
    await closing;
    expect(await checking).toBeInstanceOf(Error);
    expect((await readExternalConfig(locked.docs)).checks).toEqual([]);
  });
});

/**
 * **后台服务的组装与收场**：守住启动、接管与关闭之间的生命周期边界。
 *
 * 拆掉的是：`parent-watchdog` 的"父没了就自杀"、壳侧 `supervise` 的重启循环、
 * 壳把 stderr 转进 `sidecar.log`。替代品分别是 `outliveParent()`、平台自启机制（不归本包）、
 * 以及 `health/log.ts` 那份自己轮转的日志。这些东西**各自都有用例**——本文件守的是
 * "它们真的被接上了"，那是另一回事，也是本仓点名过的 Wire 阶段（`orphanJobsOf` 形态：
 * 有实现、有用例、有导出，全仓零调用者）。
 *
 * 逐条对应 §6 与 §4 交回来的两份接线清单，外加 §2 自己那几件。
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createProcessContext, SYSTEM_CONFIG_KEY } from '@topos/core';
import { pluginPackageDigest } from '@topos/plugin-runtime';

import { dispatchControl } from '@/control.js';
import { readDaemonEndpoint } from '@/daemon-endpoint.js';
import { createRotatingLog, parseHeartbeat, readHealth } from '@/health/index.js';
import {
  createDaemonStop,
  daemonHeartbeatPath,
  daemonLogPath,
  shutdownHost,
  startDaemon,
  type DaemonHandle,
} from '@/main.js';
import { readLock } from '@/session-lock.js';
import { acquireSingleInstance } from '@/single-instance.js';

import { tempHome } from './support.js';

/** 等一个条件成立。**轮询 tick，不是"睡 N 毫秒然后直接断言"**。 */
async function until(ready: () => boolean, budgetMs = 5_000): Promise<void> {
  const deadline = Date.now() + budgetMs;
  while (!ready()) {
    if (Date.now() > deadline) {
      throw new Error('等待超时：条件始终没有成立');
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }
}

const running: DaemonHandle[] = [];
const dirs: string[] = [];
const ACTIVATION_GATE_KEY = '__topos_host_activation_fixture_gate__';
let finishActivation: (() => void) | undefined;

afterEach(async () => {
  finishActivation?.();
  finishActivation = undefined;
  delete (globalThis as Record<string, unknown>)[ACTIVATION_GATE_KEY];
  for (const one of running.splice(0)) {
    await one.stop();
  }
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

/** 一条收得到 stderr 的假流。**不许让用例去劫持进程真正的 stderr。** */
function sink() {
  const lines: string[] = [];
  return {
    lines,
    stream: {
      write: (chunk: string | Uint8Array) => {
        lines.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
        return true;
      },
    },
  };
}

async function start(
  options: {
    readonly now?: () => number;
    readonly beatIntervalMs?: number;
    readonly argv?: readonly string[];
    /** 已经铺好东西的那个数据根。不给就现开一个。 */
    readonly home?: string;
    readonly pluginCatalogRoot?: string;
  } = {},
) {
  const home = options.home ?? (await tempHome());
  if (options.home === undefined) {
    dirs.push(home);
  }
  const err = sink();
  const originalWrite = err.stream.write;
  const daemon = await startDaemon({
    target: { home, userId: 'local' },
    argv: options.argv ?? [],
    stderr: err.stream,
    ...(options.pluginCatalogRoot === undefined
      ? {}
      : { pluginCatalogRoot: options.pluginCatalogRoot }),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.beatIntervalMs === undefined ? {} : { beatIntervalMs: options.beatIntervalMs }),
  });
  running.push(daemon);
  return { daemon, home, err, originalWrite };
}

async function syntheticPluginCatalog(waitForActivation = false): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-host-plugin-catalog-'));
  dirs.push(root);
  const packageRoot = path.join(root, 'packages', 'fixture');
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  await writeFile(
    path.join(packageRoot, 'dist', 'plugin.js'),
    `export async function activate(registrar) { ${waitForActivation ? `await globalThis[${JSON.stringify(ACTIVATION_GATE_KEY)}]; ` : ''}registrar.register('control', 'ping', { api: 'topos.platform-control.v1', methods: ['ping'], handle: async () => ({ ok: true }) }); }\n`,
  );
  await writeFile(
    path.join(packageRoot, 'dist', 'migrate.js'),
    "export function migrate() { return { writes: [{ target: { locator: 'doc:config.json', selector: '/extensions/fixture' }, value: { migrated: true } }], secretWrites: [], cleanup: [] }; }\n",
  );
  const id = '@fixture/host-wire';
  const manifest = {
    id,
    version: '1.0.0',
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    migration: {
      entry: 'dist/migrate.js',
      legacySources: [
        { id: 'legacy', locator: 'doc:config.json', selectors: ['/legacy'], required: true },
      ],
      targets: [{ locator: 'doc:config.json', selectors: ['/extensions/fixture'] }],
    },
    capability: {
      key: 'host-wiring-fixture',
      title: '宿主接线夹具',
      description: '验证组合根只消费通用目录。',
      defaultEnabled: true,
      dependencies: [],
      requires: [],
      modelSlots: [],
    },
    declares: {
      tools: [],
      prompts: [],
      controls: ['ping'],
      surfaces: [],
      appActions: [],
      events: [],
      interceptors: [],
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    },
  };
  await writeFile(
    path.join(root, 'plugin-catalog.json'),
    JSON.stringify({
      version: 1,
      profile: 'fixture',
      entries: [
        {
          manifest,
          packageRoot: 'packages/fixture',
          digest: await pluginPackageDigest(packageRoot),
          pluginKey: `p_${Buffer.from(id).toString('base64url')}`,
          policy: { trusted: true, removable: false, nativeCapabilities: [] },
          dependencyClosure: [],
        },
      ],
    }),
  );
  return root;
}

describe('起来之后盘上留下的那几样', () => {
  it('后台激活：开放控制面时插件尚未激活且不报停用，随后激活并广播', async () => {
    const gate = new Promise<void>((resolve) => {
      finishActivation = resolve;
    });
    (globalThis as Record<string, unknown>)[ACTIVATION_GATE_KEY] = gate;
    const pluginCatalogRoot = await syntheticPluginCatalog(true);
    const home = await tempHome();
    dirs.push(home);
    await writeFile(
      path.join(home, SYSTEM_CONFIG_KEY),
      JSON.stringify({ version: 2, legacy: true, extensions: {} }),
    );
    const daemon = await startDaemon({
      target: { home, userId: 'local' },
      argv: [],
      stderr: sink().stream,
      pluginCatalogRoot,
      deferPluginActivation: true,
    });
    running.push(daemon);

    expect(daemon.listening.port).toBeGreaterThan(0);
    expect(daemon.plugins.snapshot().catalog.map((entry) => entry.state)).toEqual(['activating']);
    expect(daemon.plugins.registry.list('control')).toEqual([]);
    const changes: string[] = [];
    const unsubscribe = daemon.host.onEnvelope((envelope) => {
      if (envelope.type === 'catalog') {
        changes.push(envelope.change);
      }
    });

    // 走真实控制面：第一屏的读取当场答，调用插件要等激活结束，而不是报插件不可用。
    const rpc = (method: string, params: Record<string, unknown> = {}) =>
      dispatchControl(daemon.host, { jsonrpc: '2.0', id: 1, method, params });
    const listed = (await rpc('plugin.list')) as {
      result?: readonly { state?: string; enablement?: { enabled?: boolean } }[];
    };
    expect(listed.result?.map((row) => row.state)).toEqual(['activating']);
    expect(listed.result?.map((row) => row.enablement?.enabled)).toEqual([true]);
    expect(changes).toEqual([]);
    finishActivation?.();
    finishActivation = undefined;
    const called = await rpc('plugin.call', { pluginId: '@fixture/host-wire', method: 'ping' });
    expect(called).toMatchObject({ result: { ok: true } });

    await vi.waitFor(() => {
      expect(daemon.plugins.snapshot().catalog.map((entry) => entry.state)).toEqual(['active']);
    });
    await vi.waitFor(() => expect(changes).toContain('plugins'));
    const activated = (await rpc('plugin.list')) as {
      result?: readonly { state?: string; enablement?: { enabled?: boolean } }[];
    };
    expect(activated.result?.map((row) => [row.state, row.enablement?.enabled])).toEqual([
      ['active', true],
    ]);
    unsubscribe();
    expect(daemon.plugins.registry.list('control')).toHaveLength(1);
    expect(await readFile(daemonLogPath(home), 'utf8')).toContain(
      'plugin-trace 插件 @fixture/host-wire：激活完成',
    );
    await vi.waitFor(async () => {
      expect(await readFile(daemonLogPath(home), 'utf8')).toContain('phase=plugins.settled');
    });
  });

  it('组合根只给 catalog 根即可激活贡献，并在停止时全部回收', async () => {
    const pluginCatalogRoot = await syntheticPluginCatalog();
    const home = await tempHome();
    dirs.push(home);
    await writeFile(
      path.join(home, SYSTEM_CONFIG_KEY),
      JSON.stringify({ version: 2, legacy: true, extensions: {} }),
    );
    const { daemon } = await start({ home, pluginCatalogRoot });

    expect(daemon.plugins.registry.list('control')).toEqual([
      expect.objectContaining({
        id: 'ping',
        value: expect.objectContaining({ api: 'topos.platform-control.v1', methods: ['ping'] }),
      }),
    ]);
    expect(JSON.parse(await readFile(path.join(home, SYSTEM_CONFIG_KEY), 'utf8'))).toMatchObject({
      extensions: { fixture: { migrated: true } },
    });

    await daemon.stop();

    expect(daemon.plugins.registry.list()).toEqual([]);
  });

  /**
   * 历史所有权链随 v1 断代删除（design §23.3）：发行目录里残留的旧 compat 资产不再被读取，
   * 用户安全目录下也不再新建 `legacy-ownership` 流；已有的那份不读不删。
   */
  it('发行目录残留的历史所有权资产不再被读取，也不在用户安全目录建账', async () => {
    const pluginCatalogRoot = await syntheticPluginCatalog();
    await mkdir(path.join(pluginCatalogRoot, 'compat'), { recursive: true });
    await writeFile(path.join(pluginCatalogRoot, 'compat', 'legacy-ownership-catalog.json'), '{');
    const home = await tempHome();
    dirs.push(home);
    await writeFile(
      path.join(home, SYSTEM_CONFIG_KEY),
      JSON.stringify({ version: 2, legacy: true, extensions: {} }),
    );

    const { daemon } = await start({ home, pluginCatalogRoot });
    const process = createProcessContext({ home });
    const legacyStore = path.join(process.layout.user('local').security, 'legacy-ownership');

    expect(daemon.plugins.registry.list('control')).toEqual([
      expect.objectContaining({
        id: 'ping',
        value: expect.objectContaining({ api: 'topos.platform-control.v1', methods: ['ping'] }),
      }),
    ]);
    await expect(
      readFile(path.join(legacyStore, 'claims-v1', 'events-00000.jsonl')),
    ).rejects.toThrow();
    expect(await process.docs.list(legacyStore)).toEqual([]);

    process.dispose();
    await daemon.stop();
  });

  it('心跳落在约定的落点上，写的是本进程', async () => {
    const { home } = await start();

    const record = parseHeartbeat(await readFile(daemonHeartbeatPath(home), 'utf8'));

    expect(record?.pid).toBe(process.pid);
    expect(record).not.toHaveProperty('lastScheduledEpochMs');
    expect(record).not.toHaveProperty('scheduleIntervalMs');
  });

  it('监管方式从命令行读，不去嗅探环境变量', async () => {
    const supervised = await start({ argv: ['--supervised'] });
    const alone = await start({ argv: [] });

    expect(
      parseHeartbeat(await readFile(daemonHeartbeatPath(supervised.home), 'utf8'))?.supervision,
    ).toBe('platform');
    expect(
      parseHeartbeat(await readFile(daemonHeartbeatPath(alone.home), 'utf8'))?.supervision,
    ).toBe('on-demand');
  });

  it('端点记录带着一份可兑的引导凭据——壳读得到才连得上', async () => {
    const { home } = await start();

    const read = await readDaemonEndpoint(home);

    expect(read.state).toBe('live');
  });

  it('就绪通知**一个凭证都不带**，且落进排障日志', async () => {
    const { daemon, home, err } = await start();

    const line = err.lines.find((one) => one.includes('"ready"')) ?? '';
    expect(JSON.parse(line)).toEqual({
      ready: true,
      address: daemon.listening.address,
      port: daemon.listening.port,
    });
    /*
     * 令牌一个字节都不许出现在这条通知里。从前那一行（`sidecarHello`）带着它，
     * 前提是"壳 spawn 了它、从管道里读走"；壳不再 spawn 之后，输出的去处由平台决定——
     * launchd / systemd 会把它重定向进一份没人管权限也没人轮转的文件。
     */
    expect(line).not.toContain(daemon.listening.token);
    expect(await readFile(daemonLogPath(home), 'utf8')).toContain('"ready"');
  });

  it('就绪通知排在引导凭据落盘之后——看到它就该能去连了', async () => {
    const { home, err } = await start();

    expect(err.lines.some((one) => one.includes('"ready"'))).toBe(true);
    // 通知已经发出去了，那么此刻盘上必须已经有可兑的那一份。
    expect((await readDaemonEndpoint(home)).state).toBe('live');
  });
});

describe('stderr 有落点了', () => {
  it('写到 stderr 上的东西同时进轮转日志', async () => {
    const { home, err } = await start();

    // 写的是**被接管的那条流**。用例不许去劫持进程真正的 stderr：那会把同一次运行里
    // 别的用例写出去的东西一并抄进这份日志，断言随之变成看运气。
    err.stream.write('[topos-host] 一条排障线索\n');

    expect(await readFile(daemonLogPath(home), 'utf8')).toContain('一条排障线索');
    // **原路照走**：从终端起它的人不该因此看不到东西。
    expect(err.lines.join('')).toContain('一条排障线索');
  });
});

describe('收场', () => {
  it('外层七阶段并发只执行一次，严格复用同一 Promise', async () => {
    const calls: string[] = [];
    const stage = (name: string) => async (): Promise<void> => {
      calls.push(name);
    };
    const stop = createDaemonStop({
      closeBackgroundServices: stage('background'),
      revokePlugins: stage('revoke'),
      sealBook: stage('seal'),
      shutdownHost: stage('host'),
      restoreRoot: stage('root'),
      releaseLock: stage('lock'),
      stopLogging: stage('logging'),
    });

    const first = stop();
    const second = stop();

    expect(second).toBe(first);
    await Promise.all([first, second]);
    expect(stop()).toBe(first);
    expect(calls).toEqual(['background', 'revoke', 'seal', 'host', 'root', 'lock', 'logging']);
  });

  /**
   * 端点记录与会话锁一样不留，**心跳留一份终局记录**。
   *
   * 这三份的去留不是同一件事：前两份留着就是一句会被人照着做的假话（一份可兑的引导
   * 凭据、一把有主的锁），而心跳文件带走的不止一档判定——「应用未运行期间错过了几次」
   * 那一格的起点（`beatEpochMs`）就在里面。收场因此改成写一份 `lifecycle: 'closed'`：
   * 起点还在，而"没在跑"与"异常退出"改由那一格分开（`health/verdict.ts`）。
   */
  it('端点记录与会话锁一样不留；心跳留下的是一份写着已收场的终局记录', async () => {
    const { daemon, home } = await start();
    await daemon.host.createWorkspace('w1', 'w1');
    daemon.host.selectWorkspace('w1');
    await daemon.host.createSession('s1', 'w1');

    await running.splice(running.indexOf(daemon), 1)[0]?.stop();

    expect(await readLock(daemon.host.process.docs, 's1')).toBeNull();
    expect((await readDaemonEndpoint(home)).state).toBe('missing');
    const closed = parseHeartbeat(await readFile(daemonHeartbeatPath(home), 'utf8'));
    expect(closed?.lifecycle).toBe('closed');
    expect(closed?.beatEpochMs).toBeGreaterThan(0);
    // 而这一份读出来是"没在跑"，不是"异常退出"。
    expect(readHealth({ path: daemonHeartbeatPath(home), nowEpochMs: Date.now() }).reason).toBe(
      'absent',
    );
  });

  /**
   * **壳连着的时候收场，盘上不许冒出一份新的端点记录。**
   *
   * `listening.close()` 里 `socket.destroy()` 是同步发起的，`'close'` 却是异步 emit
   * 的——于是 `clientClosed()` 会在关监听**之后**才被调到，那本账照着"最后一条断开就
   * 重铸"的规矩往盘上写一份**崭新的、可兑的**引导凭据，与 `removeDaemonEndpoint()`
   * 抢同一个文件名。
   *
   * 实测（修之前）：`readDaemonEndpoint()` 读回 **`live`**——盘上躺着一份可兑的凭据，
   * 指向一个**已经关掉的端口**。用户下一次打开应用照着它连过去必然失败，而失败的
   * 措辞与真实原因对不上；更糟的是"兑掉即失效、且不重铸"这条裁决买到的那次真警报，
   * 被一份收场时凭空补出来的凭据抵消掉了。
   *
   * 上面那条「一样不留」测不出这件事：它一条客户端连接都没建过。
   */
  it('**壳连着时收场**：盘上那份端点记录照样被带走，不会凭空补出一份新的', async () => {
    const { daemon, home } = await start();
    const ws = new WebSocket(`${daemon.listening.controlUrl}?token=${daemon.listening.token}`);
    await new Promise<void>((resolve) => {
      ws.addEventListener('open', () => {
        resolve();
      });
    });
    const handle = running.splice(running.indexOf(daemon), 1)[0];

    await handle?.stop();
    /*
     * 收场之后再给那次迟到的重铸一个**真实的出错机会**：轮询到 `'close'` 真的派发
     * 完为止，而不是收场一返回就断言。少了这一步，这条用例在洞还开着时也会绿。
     */
    await until(() => ws.readyState === WebSocket.CLOSED);
    for (let round = 0; round < 20; round += 1) {
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
    }

    expect((await readDaemonEndpoint(home)).state).toBe('missing');
  });

  it('并发收场共享同一门闩，收完再调仍复用同一结局', async () => {
    const { daemon } = await start();
    const handle = running.splice(running.indexOf(daemon), 1)[0];

    const first = handle?.stop();
    const second = handle?.stop();

    expect(second).toBe(first);
    await expect(Promise.all([first, second])).resolves.toEqual([undefined, undefined]);
    expect(handle?.stop()).toBe(first);
  });

  it.each(['background', 'scopes'] as const)(
    '%s 失败仍带走端点、释放 daemon 锁并撤销日志接管',
    async (stage) => {
      const { daemon, home, err, originalWrite } = await start();
      running.splice(running.indexOf(daemon), 1);
      const marker = new Error(`STOP_${stage.toUpperCase()}_FAILED`);
      let restoreFailure = (): void => undefined;
      if (stage === 'background') {
        const spy = vi
          .spyOn(daemon.host, 'closePluginBackgroundServices')
          .mockRejectedValue(marker);
        restoreFailure = () => spy.mockRestore();
      } else {
        const spy = vi.spyOn(daemon.host, 'closePluginDataScopes').mockRejectedValue(marker);
        restoreFailure = () => spy.mockRestore();
      }
      try {
        const failed = await daemon.stop().then(
          () => undefined,
          (error: unknown) => error,
        );

        expect(failed).toBeInstanceOf(AggregateError);
        expect(nestedErrors(failed)).toContain(marker);
        expect((await readDaemonEndpoint(home)).state).toBe('missing');
        const reacquired = await acquireSingleInstance({ home });
        expect(reacquired.ok).toBe(true);
        if (reacquired.ok) {
          await reacquired.release();
        }
        expect(err.stream.write).toBe(originalWrite);
        const closedLog = await readFile(daemonLogPath(home), 'utf8');
        err.stream.write('[topos-host] 收场之后的一行\n');
        expect(await readFile(daemonLogPath(home), 'utf8')).toBe(closedLog);
      } finally {
        restoreFailure();
        await daemon.stop().catch(() => undefined);
      }
    },
  );

  it('plugin revoke 失败仍带走端点、释放 daemon 锁并撤销日志接管', async () => {
    const pluginCatalogRoot = await syntheticPluginCatalog();
    const home = await tempHome();
    dirs.push(home);
    await writeFile(
      path.join(home, SYSTEM_CONFIG_KEY),
      JSON.stringify({ version: 2, legacy: true, extensions: {} }),
    );
    const { daemon, err, originalWrite } = await start({ home, pluginCatalogRoot });
    running.splice(running.indexOf(daemon), 1);
    const marker = new Error('STOP_REVOKE_FAILED');
    const releaseFailure = daemon.plugins.registry.onDrain(() => {
      throw marker;
    });
    try {
      const failed = await daemon.stop().then(
        () => undefined,
        (error: unknown) => error,
      );

      expect(failed).toBeInstanceOf(AggregateError);
      expect(nestedErrors(failed)).toContain(marker);
      expect((await readDaemonEndpoint(home)).state).toBe('missing');
      const reacquired = await acquireSingleInstance({ home });
      expect(reacquired.ok).toBe(true);
      if (reacquired.ok) {
        await reacquired.release();
      }
      expect(err.stream.write).toBe(originalWrite);
      const closedLog = await readFile(daemonLogPath(home), 'utf8');
      err.stream.write('[topos-host] 收场之后的一行\n');
      expect(await readFile(daemonLogPath(home), 'utf8')).toBe(closedLog);
    } finally {
      releaseFailure();
    }
  });
});

function nestedErrors(error: unknown): readonly unknown[] {
  return error instanceof AggregateError
    ? error.errors.flatMap((nested) => [nested, ...nestedErrors(nested)])
    : [];
}

/**
 * 收场那四步的**先后**。
 *
 * 用假件而不是真宿主：要断言的是顺序本身，而顺序在真宿主上只能靠副作用间接推断，
 * 那种推断在顺序写反时照样可能通过。
 */
function fakeParts() {
  const calls: string[] = [];
  return {
    calls,
    host: {
      closePluginDataScopes: async () => {
        calls.push('scopes');
      },
      releaseSessionLocks: async () => {
        calls.push('release');
      },
      dispose: () => {
        calls.push('dispose');
      },
    },
    listening: {
      close: async () => {
        calls.push('close');
      },
    },
    heartbeat: {
      stop: () => {
        calls.push('heartbeat');
      },
    },
    endpoint: async () => {
      calls.push('endpoint');
    },
  };
}

describe('收场的先后', () => {
  it('心跳停在**释放会话锁之后**', async () => {
    const parts = fakeParts();

    await shutdownHost(parts);

    /*
     * 顺序不是随手排的，逐条都有理由：
     *
     *  - `close` 在最前：反过来的话，一个刚进来的 `session.submit` 会在还锁之后重新取
     *    一把，而进程随即退出——那把锁就留在盘上，冒充"上次崩了"。
     *  - `heartbeat` 在 `release` **之后**：心跳停表会把心跳文件删掉，而"没有心跳文件"
     *    的意思是"它没在跑"。排在还锁之前的话，那段窗口里读方看到的是一个已经不在的
     *    服务**却还握着一把活锁**——那正是 `parent-watchdog.ts` 描述的孤儿形态换了个主语。
     *  - `endpoint` 排在最后：删端点记录是可能抛的动作（权限、IO），任何可能抛的东西都
     *    不许排在还锁前面。它删不掉也不会把客户端引到死端口——端点记录自己带着
     *    "写它的进程还在不在"这条陈旧判定。
     */
    expect(parts.calls).toEqual(['close', 'scopes', 'release', 'heartbeat', 'dispose', 'endpoint']);
  });

  it('不给心跳与端点也照常收场——命令行与用例这两样都没有', async () => {
    const parts = fakeParts();

    await shutdownHost({ host: parts.host, listening: parts.listening });

    expect(parts.calls).toEqual(['close', 'scopes', 'release', 'dispose']);
  });
});

describe('日志落点', () => {
  it('轮转日志接着盘上那一份算，不从零算', async () => {
    const home = await tempHome();
    dirs.push(home);
    const first = createRotatingLog({ path: path.join(home, 'x.log') });
    first.write('第一行');
    first.close();
    const second = createRotatingLog({ path: path.join(home, 'x.log') });
    second.write('第二行');
    second.close();

    expect(await readFile(path.join(home, 'x.log'), 'utf8')).toBe('第一行\n第二行\n');
  });

  it('日志落在数据根之下，不落到系统临时目录里', async () => {
    const home = await tempHome();
    dirs.push(home);

    expect(daemonLogPath(home).startsWith(home)).toBe(true);
    expect(daemonLogPath(home).startsWith(`${os.tmpdir()}${path.sep}topos-host.log`)).toBe(false);
  });
});

/**
 * **装到一半炸了，也要拆干净。**
 *
 * `startDaemon` 是转出去的公开 API（`topos daemon start` 在同一进程里调它）。从前
 * `startListening` 成功之后到 `return` 之间还有四步（`arm()`、心跳、探针、调度循环），
 * **一个清理路径都没有**——那条路上抛出去会留下：锁没还、HTTP 面还在监听、宿主没
 * dispose、`process.stderr` 被 `captureStderr` 永久劫持、轮转日志没关。
 *
 * 其中"锁没还"是最贵的：这个数据根**下一次启动会撞上一把没有主人的锁**，而端口这条路
 * 的全部价值就是"进程一没锁就没了"。
 */
describe('装配到一半失败：倒着拆干净', () => {
  /**
   * 让装配在 `startListening` **之后**炸。
   *
   * 用户目录名不合法（`automationStoreFor` → `createAutomationStore` 的 `assertId`
   * 当场拒），而那一步排在监听、引导凭据、心跳、探针之后——正是那段没有清理路径的窗口。
   */
  async function startDoomed(home: string) {
    const err = sink();
    // 装配之前流上那个 `write`。**撤不撤得干净，只有拿它比才问得出来。**
    const originalWrite = err.stream.write;
    const failed = await startDaemon({
      target: { home, userId: '../逃逸' },
      argv: [],
      stderr: err.stream,
    }).then(
      () => undefined,
      (error: unknown) => error,
    );
    return { err, failed, originalWrite };
  }

  it('抛出去了，而不是交回一个半装好的句柄', async () => {
    const home = await tempHome();
    dirs.push(home);

    const { failed } = await startDoomed(home);

    expect(failed).toBeInstanceOf(Error);
  });

  it('单实例锁还回去了——否则这个数据根下一次根本起不来', async () => {
    const home = await tempHome();
    dirs.push(home);
    await startDoomed(home);

    const again = await acquireSingleInstance({ home });

    expect(again.ok).toBe(true);
    if (again.ok) {
      await again.release();
    }
  });

  it('盘上那份端点记录带走了——留着它，客户端会连向一个死端口', async () => {
    const home = await tempHome();
    dirs.push(home);

    await startDoomed(home);

    expect((await readDaemonEndpoint(home)).state).toBe('missing');
  });

  const logTextOf = (home: string): Promise<string> => readFile(daemonLogPath(home), 'utf8');

  /**
   * **判据的前提是日志里本来就有东西**，否则这一条是句空话。
   *
   * 曾经它是：装到一半死掉的这一路一行 stderr 都没写过，日志文件压根不存在，读不到
   * 就当空串——前后一比就是 `expect('').toBe('')`，恒真。实测过：把收场那一步的
   * `stopCapture()` 删掉，它**照样绿**（补丁还留在流上，但 `log.close()` 已经把写入
   * 变成空操作，文件仍然不会被创建）。
   *
   * 现在失败那一路自己会写一行「已回滚本次装配」（`startDaemon` 的 catch，排在
   * `unwind.run()` 之前），日志因此一定存在且非空。`before` 非空这一格是**判据的
   * 前提**，塌了上面那半句就又成了空对空，所以单独断一次。
   */
  it('stderr 的接管撤销了、日志关了——不留一条永久劫持', async () => {
    const home = await tempHome();
    dirs.push(home);
    const { err, originalWrite } = await startDoomed(home);
    const before = await logTextOf(home);

    err.stream.write('[topos-host] 拆干净之后写的一行\n');

    /*
     * **第一格才是"撤销"本身**：补丁有没有从流上摘掉。
     *
     * 光看日志内容判不出来——`stopCapture()` 与 `log.close()` 在同一段收场里，
     * 而关掉的日志会把"补丁还留在流上"这件事一起遮住（写进去是空操作）。实测过：
     * 删掉 `stopCapture()` 那一行，只断日志内容的写法**照样绿**。
     *
     * 后两格守的是另外两件：那一行仍然照常走它自己那条流（原路照走从来没变），
     * 以及它不再被抄进日志。`before` 非空是最后一格的**前提**——它塌了，
     * 那一格就退化成空对空（这条路上曾经正是如此）。
     */
    expect(err.stream.write).toBe(originalWrite);
    expect(err.lines.join('')).toContain('拆干净之后写的一行');
    expect(before).not.toBe('');
    expect(await logTextOf(home)).toBe(before);
  });
});

/**
 * **心跳落盘失败写的是注入的那条 stderr，不是 `process.stderr`。**
 *
 * 同一个函数里另外四处写的都是注入的那条。这一处漏了的后果有两个，都不响：用例看不见
 * 心跳落盘失败，而它也不进轮转日志——**"心跳写不下去"恰恰是排障时最想知道的那类事实**。
 */
describe('心跳落盘失败有落点', () => {
  it('写不下去时那条错落进注入的 stderr，也落进排障日志', async () => {
    const home = await tempHome();
    dirs.push(home);
    /*
     * 心跳的落点上摆一个**非空目录**：`renameSync(tmp, target)` 当场失败。
     * 用户把数据目录同步到网盘、或者手工建了个同名目录，都是这个形态。
     */
    await mkdir(path.join(daemonHeartbeatPath(home), '占位'), { recursive: true });

    const { err, home: started } = await start({ home });

    expect(err.lines.join('')).toContain('心跳落盘失败');
    expect(await readFile(daemonLogPath(started), 'utf8')).toContain('心跳落盘失败');
  });
});

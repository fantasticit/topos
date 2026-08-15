/**
 * tasks §4：插件宿主的四件事——**起得来、数得清、杀得掉、死了有交代**，
 * 外加一条更根本的：**它压根不在本进程里跑**。
 *
 * 用**真子进程**测崩溃、取消与环境：替身能证明的只是"我们记得调用了某个方法"，
 * 而这几条被测的性质恰恰是"操作系统层面那个进程真的没了"、"它的环境里真的没有那个变量"。
 * 沙箱与出网限制用**桩后端 + 真接缝**：桩把策略写成一个子进程看得见的环境变量，
 * 于是"策略真的传到了起进程那一步"可以由被起来的那个进程自己作证，
 * 而不是由一次 spy 调用作证。
 */
import { mkdtempSync, readFileSync, realpathSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  POSIX_ENV_EXEC_PATH,
  createSandbox,
  type ConfinedArgv,
  type SandboxBackend,
  type SandboxPolicy,
} from '@/exec';
import { createNodeProcessRunner } from '@/node/process-runner';
import { PROTOCOL_MAJOR_VERSION, encodeFrame, type ServerFrame } from '@/protocol';
import type { ProcessRunRequest, ProcessRunResult, ProcessRunner } from '@/tools/ports';
import {
  createPluginHost,
  orphanPluginsOf,
  pluginEntryArgv,
  type InstalledPlugin,
  type PluginHost,
  type PluginRecord,
} from '@/plugin/host';
import { PluginError, type PluginActivation, type PluginCapability } from '@/plugin/types';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const roots: string[] = [];
let host: PluginHost | undefined;

/** 宿主环境里的一条"凭证"。测的是它**不会**跟着插件进程走。 */
const HOST_CREDENTIAL = 'TOPOS_TEST_MODEL_API_KEY';

beforeEach(() => {
  process.env[HOST_CREDENTIAL] = 'sk-绝不该出现在插件进程里';
});

afterEach(async () => {
  await host?.stopAll();
  host = undefined;
  delete process.env[HOST_CREDENTIAL];
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'topos-plugin-')));
  roots.push(root);
  return root;
}

// ── 桩：把策略写成子进程看得见的事实 ─────────────────────────────────────

/**
 * 桩沙箱后端。真接缝（`createSandbox`）+ 桩后端：接缝那一侧的断言与 fail-closed 是真的，
 * 而包装结果被做成一条**子进程能自己读出来的**环境赋值——于是"模式真的传到了 spawn"
 * 由被起来的那个进程作证，不是由一次记账作证。
 */
function envStampBackend(): SandboxBackend {
  return {
    id: 'stub-stamp',
    supports: () => true,
    confine: (argv: readonly string[], policy: SandboxPolicy): ConfinedArgv => ({
      backend: 'stub-stamp',
      argv: [POSIX_ENV_EXEC_PATH, `TOPOS_SANDBOX_MODE=${policy.mode}`, ...argv],
      enforcement: 'full',
      denialSignatures: [],
      runnerFailureRules: [],
    }),
  };
}

/** 原样透传的后端。只给"要测的正是 argv[0] 本身起不来"那一条用。 */
function passthroughBackend(): SandboxBackend {
  return {
    id: 'stub-passthrough',
    supports: () => true,
    confine: (argv: readonly string[]): ConfinedArgv => ({
      backend: 'stub-passthrough',
      argv: [...argv],
      enforcement: 'partial',
      denialSignatures: [],
      runnerFailureRules: [],
    }),
  };
}

/** 出网限制的桩：同样把"这个进程被关掉了出站网络"写成进程自己读得到的事实。 */
const stubEgress = {
  confineEgress: (argv: readonly string[]): readonly string[] => [
    POSIX_ENV_EXEC_PATH,
    'TOPOS_EGRESS=denied',
    ...argv,
  ],
};

/** 数进程：包住真运行器，只多做一件事——记一笔。判据是 spawn 次数，不是标志位。 */
function countingRunner(inner: ProcessRunner): { runner: ProcessRunner; spawns: () => number } {
  let calls = 0;
  return {
    runner: {
      run: (request: ProcessRunRequest): Promise<ProcessRunResult> => {
        calls += 1;
        return inner.run(request);
      },
    },
    spawns: () => calls,
  };
}

// ── 插件夹具 ──────────────────────────────────────────────────────────────

interface Fixture {
  readonly installed: InstalledPlugin;
  readonly argv: readonly string[];
}

function fixture(options: {
  id: string;
  argv: readonly string[];
  activation?: readonly PluginActivation[];
  capabilities?: readonly PluginCapability[];
  network?: boolean;
}): Fixture {
  const capabilities = options.capabilities ?? [];
  return {
    argv: options.argv,
    installed: {
      root: packageRoot,
      manifest: {
        id: options.id,
        name: options.id,
        description: `夹具插件 ${options.id}`,
        version: '1.0.0',
        capabilities,
        contributions: ['tools'],
        activation: options.activation ?? ['onToolCall'],
        entry: 'dist/index.js',
      },
      policy: {
        mode: 'workspace-write',
        network: options.network ?? capabilities.includes('network'),
        subprocess: capabilities.includes('subprocess'),
        askUser: capabilities.includes('ask-user'),
      },
    },
  };
}

interface Harness {
  readonly host: PluginHost;
  readonly spawns: () => number;
  readonly frames: [string, ServerFrame][];
  readonly rejects: [string, PluginError][];
  readonly decodeErrors: string[];
  readonly workspaceRoot: string;
}

function makeHost(fixtures: readonly Fixture[], workspaceRoot = makeRoot()): Harness {
  const argvById = new Map(fixtures.map((item) => [item.installed.manifest.id, item.argv]));
  const counted = countingRunner(createNodeProcessRunner());
  const frames: [string, ServerFrame][] = [];
  const rejects: [string, PluginError][] = [];
  const decodeErrors: string[] = [];
  const created = createPluginHost({
    plugins: fixtures.map((item) => item.installed),
    runner: counted.runner,
    sandbox: createSandbox({ backends: [envStampBackend()] }),
    egress: stubEgress,
    workspaceRoot,
    // 逐条给，**不继承宿主**：合并等于把凭证默认交给三方进程。
    env: { PATH: process.env.PATH ?? '' },
    lifecycleId: 'life-1',
    timeoutMs: 20_000,
    argvOf: (plugin) => argvById.get(plugin.manifest.id) ?? [],
    onFrame: (id, frame) => frames.push([id, frame]),
    onReject: (id, error) => rejects.push([id, error]),
    onFrameError: (_id, error) => decodeErrors.push(error.code),
  });
  host = created;
  return { host: created, spawns: counted.spawns, frames, rejects, decodeErrors, workspaceRoot };
}

// ── 子进程代码 ────────────────────────────────────────────────────────────

const NODE = process.execPath;

function dumpsEnv(file: string): readonly string[] {
  return [
    NODE,
    '-e',
    `require('fs').writeFileSync(${JSON.stringify(file)}, JSON.stringify(process.env))`,
  ];
}

function writesAfter(file: string, delayMs: number): readonly string[] {
  return [
    NODE,
    '-e',
    `setTimeout(function(){require('fs').writeFileSync(${JSON.stringify(file)}, 'alive')}, ${String(delayMs)})`,
  ];
}

function emits(text: string): readonly string[] {
  return [NODE, '-e', `process.stdout.write(${JSON.stringify(text)})`];
}

const exitsWith = (code: number): readonly string[] => [
  NODE,
  '-e',
  `process.exit(${String(code)})`,
];

async function waitFor(check: () => boolean, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) {
      throw new Error('等插件状态超时');
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function statusOf(current: PluginHost, id: string): string {
  return current.list().find((record) => record.id === id)?.status ?? '(没有这条记录)';
}

function readEnv(file: string): Record<string, string> {
  return JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;
}

// ── 1. 插件不在本进程里跑 ─────────────────────────────────────────────────

describe('插件宿主：主进程内不加载执行插件代码', () => {
  const source = readFileSync(path.join(packageRoot, 'src/plugin/host.ts'), 'utf8');
  /** 剥掉注释，避免"注释里提到 require"被误判成真的用了它。 */
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

  it('没有任何动态 import / require —— 那是把三方代码拉进本进程的唯一入口', () => {
    expect(/\bimport\s*\(/.test(code)).toBe(false);
    expect(/\brequire\s*\(/.test(code)).toBe(false);
    expect(/createRequire/.test(code)).toBe(false);
  });

  it('没有 eval / new Function —— 换个写法把三方代码拉进来也不行', () => {
    expect(/\beval\s*\(/.test(code)).toBe(false);
    expect(/new\s+Function\s*\(/.test(code)).toBe(false);
  });

  it('静态导入只指向运行时自己的模块，没有一条通向插件包', () => {
    const specifiers = [...code.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1] ?? '',
    );

    expect(specifiers.filter((spec) => !spec.startsWith('.') && !spec.startsWith('node:'))).toEqual(
      [],
    );
  });

  it('不认识 node:child_process —— 起进程经 subprocess 接缝', () => {
    expect(/child_process/.test(code)).toBe(false);
  });

  it('不读宿主环境 —— 环境由调用方逐条给（凭证泄漏路径不会有测试变红，只能靠这条挡）', () => {
    expect(/process\s*\.\s*env/.test(code)).toBe(false);
  });
});

// ── 2. 崩溃不影响宿主 ─────────────────────────────────────────────────────

describe('插件宿主：崩溃不影响宿主', () => {
  it('插件进程非零退出后记为 failed 并带原因，宿主继续跑别的插件', async () => {
    const harness = makeHost([
      fixture({ id: 'crasher', argv: exitsWith(3) }),
      fixture({ id: 'healthy', argv: exitsWith(0) }),
    ]);

    harness.host.activate('onToolCall');
    await waitFor(
      () =>
        statusOf(harness.host, 'crasher') === 'failed' &&
        statusOf(harness.host, 'healthy') === 'stopped',
    );

    const crashed = harness.host.list().find((record) => record.id === 'crasher');
    expect(crashed?.status).toBe('failed');
    expect(crashed?.reason).toContain('3');
    // 宿主还活着：另一个插件照常跑完，没有被拖下水。
    expect(statusOf(harness.host, 'healthy')).toBe('stopped');
  }, 20_000);

  it('崩掉的插件贡献的能力从可用清单里消失', async () => {
    const harness = makeHost([
      fixture({ id: 'crasher', argv: exitsWith(3) }),
      fixture({ id: 'healthy', argv: exitsWith(0) }),
    ]);

    expect(harness.host.contributions().get('tools')).toEqual(['crasher', 'healthy']);

    harness.host.activate('onToolCall');
    await waitFor(() => statusOf(harness.host, 'crasher') === 'failed');

    expect(harness.host.contributions().get('tools')).toEqual(['healthy']);
  }, 20_000);

  it('插件根本起不来时同样有交代 —— 僵尸正是从"没人给交代"来的', async () => {
    const workspaceRoot = makeRoot();
    // 这一条要的是**进程压根没 spawn 起来**那个形态，因此限制层必须原样透传：
    // 套上包装器之后 argv[0] 是那个包装器，它起得来，"起不来"就变成了一个退出码。
    const created = createPluginHost({
      plugins: [fixture({ id: 'ghost', argv: [] }).installed],
      runner: createNodeProcessRunner(),
      sandbox: createSandbox({ backends: [passthroughBackend()] }),
      egress: { confineEgress: (argv) => argv },
      workspaceRoot,
      env: {},
      lifecycleId: 'life-1',
      argvOf: () => ['/绝对不存在的程序', '--x'],
    });
    host = created;

    created.activate('onToolCall');
    await waitFor(() => statusOf(created, 'ghost') === 'failed');

    expect(created.list().find((record) => record.id === 'ghost')?.reason).toContain('没能启动');
  }, 20_000);

  it('运行器自己炸了也收得住，插件不会永远停在 running', async () => {
    const workspaceRoot = makeRoot();
    const created = createPluginHost({
      plugins: [fixture({ id: 'p1', argv: ['x'] }).installed],
      // 唯一用替身的地方：真命令造不出"运行器自己炸了"这种形态。
      runner: { run: () => Promise.reject(new Error('运行器爆炸')) },
      sandbox: createSandbox({ backends: [envStampBackend()] }),
      egress: stubEgress,
      workspaceRoot,
      env: {},
      lifecycleId: 'life-1',
      argvOf: () => ['x'],
    });
    host = created;

    created.activate('onToolCall');
    await waitFor(() => statusOf(created, 'p1') === 'failed');

    expect(created.list().find((record) => record.id === 'p1')?.reason).toContain('运行器爆炸');
  });
});

// ── 3. 插件不持有宿主凭证 ─────────────────────────────────────────────────

describe('插件宿主：插件不持有宿主凭证', () => {
  it('插件进程的环境里没有宿主的模型端点凭证，只有逐条给它的那些', async () => {
    const workspaceRoot = makeRoot();
    const dump = path.join(workspaceRoot, 'env.json');
    const harness = makeHost([fixture({ id: 'p1', argv: dumpsEnv(dump) })], workspaceRoot);

    harness.host.activate('onToolCall');
    await waitFor(() => statusOf(harness.host, 'p1') === 'stopped');

    const childEnv = readEnv(dump);
    // 宿主此刻**确实**持有这条凭证——它没跟着插件走，才说明不是因为它压根不存在。
    expect(process.env[HOST_CREDENTIAL]).toBe('sk-绝不该出现在插件进程里');
    expect(Object.hasOwn(childEnv, HOST_CREDENTIAL)).toBe(false);
    // 逐条给的那些确实到了 —— 否则上一条会因为"什么都没给"而假绿。
    expect(childEnv.PATH).toBe(process.env.PATH);
  }, 20_000);
});

// ── 4. 按激活事件拉起（数进程） ───────────────────────────────────────────

describe('插件宿主：按激活事件拉起', () => {
  it('没触及激活事件的插件，进程一个都没起 —— 数的是 spawn 次数', async () => {
    const harness = makeHost([
      fixture({ id: 'tool', argv: exitsWith(0), activation: ['onToolCall'] }),
      fixture({ id: 'expert', argv: exitsWith(0), activation: ['onExpert'] }),
      fixture({ id: 'flow', argv: exitsWith(0), activation: ['onWorkflow'] }),
    ]);

    // 造出来还没激活时：一个进程都没有。
    expect(harness.spawns()).toBe(0);

    const started = harness.host.activate('onToolCall');
    await waitFor(() => statusOf(harness.host, 'tool') === 'stopped');

    expect(started).toEqual(['tool']);
    expect(harness.spawns()).toBe(1);
    expect(statusOf(harness.host, 'expert')).toBe('idle');
    expect(statusOf(harness.host, 'flow')).toBe('idle');
  }, 20_000);

  it('同一个激活事件来两次，不会起第二个进程', async () => {
    const harness = makeHost([
      fixture({ id: 'p1', argv: writesAfter(path.join(makeRoot(), 'never'), 8_000) }),
    ]);

    harness.host.activate('onToolCall');
    const again = harness.host.activate('onToolCall');

    expect(again).toEqual([]);
    expect(harness.spawns()).toBe(1);
    await harness.host.stopAll();
  }, 20_000);

  it('声明 onStartup 的插件只被 onStartup 拉起，不被别的事件顺手带起来', async () => {
    const harness = makeHost([
      fixture({ id: 'boot', argv: exitsWith(0), activation: ['onStartup'] }),
    ]);

    expect(harness.host.activate('onToolCall')).toEqual([]);
    expect(harness.spawns()).toBe(0);

    expect(harness.host.activate('onStartup')).toEqual(['boot']);
    expect(harness.spawns()).toBe(1);
  }, 20_000);
});

// ── 5. 声明不碰网络即进程无网络 ───────────────────────────────────────────

describe('插件宿主：能力声明即沙箱策略', () => {
  it('未声明网络的插件，其进程真的在关闭出站网络的限制下起来', async () => {
    const workspaceRoot = makeRoot();
    const dump = path.join(workspaceRoot, 'env.json');
    const harness = makeHost(
      [fixture({ id: 'offline', argv: dumpsEnv(dump), capabilities: [] })],
      workspaceRoot,
    );

    harness.host.activate('onToolCall');
    await waitFor(() => statusOf(harness.host, 'offline') === 'stopped');

    // 限制不是"存在于配置对象里"，而是被起来的那个进程自己读得到。
    expect(readEnv(dump).TOPOS_EGRESS).toBe('denied');
  }, 20_000);

  it('声明了网络的插件不被套上出网限制 —— 否则声明就成了摆设', async () => {
    const workspaceRoot = makeRoot();
    const dump = path.join(workspaceRoot, 'env.json');
    const harness = makeHost(
      [fixture({ id: 'online', argv: dumpsEnv(dump), capabilities: ['network'] })],
      workspaceRoot,
    );

    harness.host.activate('onToolCall');
    await waitFor(() => statusOf(harness.host, 'online') === 'stopped');

    expect(Object.hasOwn(readEnv(dump), 'TOPOS_EGRESS')).toBe(false);
  }, 20_000);

  it('文件效果模式同样传到了起进程那一步', async () => {
    const workspaceRoot = makeRoot();
    const dump = path.join(workspaceRoot, 'env.json');
    const harness = makeHost([fixture({ id: 'p1', argv: dumpsEnv(dump) })], workspaceRoot);

    harness.host.activate('onToolCall');
    await waitFor(() => statusOf(harness.host, 'p1') === 'stopped');

    expect(readEnv(dump).TOPOS_SANDBOX_MODE).toBe('workspace-write');
  }, 20_000);
});

// ── 6. 复用同一套协议帧 ───────────────────────────────────────────────────

const askFrame: ServerFrame = {
  v: PROTOCOL_MAJOR_VERSION,
  runId: 'run-1',
  seq: 1,
  ts: 1,
  kind: 'request',
  id: 'q1',
  request: { type: 'input', prompt: '选哪个分支？' },
};

describe('插件宿主：插件复用同一协议', () => {
  it('插件发出的请求帧被原样转给宿主界面', async () => {
    const harness = makeHost([
      fixture({
        id: 'asker',
        argv: emits(`${encodeFrame(askFrame)}\n`),
        capabilities: ['ask-user'],
      }),
    ]);

    harness.host.activate('onToolCall');
    await waitFor(() => harness.frames.length > 0);

    const [id, frame] = harness.frames[0] ?? ['', undefined];
    expect(id).toBe('asker');
    expect(frame).toEqual(askFrame);
  }, 20_000);

  it('没有换行收尾的最后一帧也不会被吞掉', async () => {
    const harness = makeHost([
      fixture({ id: 'asker', argv: emits(encodeFrame(askFrame)), capabilities: ['ask-user'] }),
    ]);

    harness.host.activate('onToolCall');
    await waitFor(() => statusOf(harness.host, 'asker') === 'stopped');

    expect(harness.frames.map(([, frame]) => frame)).toEqual([askFrame]);
  }, 20_000);

  it('没声明 ask-user 的插件提问被拒，且拒绝有码可查，不是静默丢弃', async () => {
    const harness = makeHost([
      fixture({ id: 'sneaky', argv: emits(`${encodeFrame(askFrame)}\n`), capabilities: [] }),
    ]);

    harness.host.activate('onToolCall');
    await waitFor(() => harness.rejects.length > 0);

    expect(harness.frames).toEqual([]);
    expect(harness.rejects[0]?.[0]).toBe('sneaky');
    expect(harness.rejects[0]?.[1].code).toBe('capability-denied');
  }, 20_000);

  it('解不出来的帧走解码错误出口，不当成正常输出咽下去', async () => {
    const harness = makeHost([
      fixture({ id: 'broken', argv: emits('{"v":1,"kind":"event"}\n'), capabilities: [] }),
    ]);

    harness.host.activate('onToolCall');
    await waitFor(() => harness.decodeErrors.length > 0);

    expect(harness.decodeErrors).toEqual(['missing-field']);
    expect(harness.frames).toEqual([]);
  }, 20_000);

  it('插件自己的普通日志不被当成帧，也不产生解码错误', async () => {
    const harness = makeHost([
      fixture({ id: 'chatty', argv: emits('正在初始化\n干完了\n'), capabilities: [] }),
    ]);

    harness.host.activate('onToolCall');
    await waitFor(() => statusOf(harness.host, 'chatty') === 'stopped');

    expect(harness.decodeErrors).toEqual([]);
    expect(harness.frames).toEqual([]);
  }, 20_000);
});

// ── 7. 可枚举、可取消、重启后是孤儿 ───────────────────────────────────────

describe('插件宿主：杀得掉', () => {
  it('取消之后进程真的没了 —— 它此后该写的文件一个字节都没写出来', async () => {
    const workspaceRoot = makeRoot();
    const marker = path.join(workspaceRoot, 'alive.txt');
    const harness = makeHost(
      [fixture({ id: 'p1', argv: writesAfter(marker, 1_200) })],
      workspaceRoot,
    );

    harness.host.activate('onToolCall');
    expect(await harness.host.stop('p1')).toBe(true);

    // 等过它本该动手的时刻：只标状态不杀进程的实现会在这里露馅。
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    expect(existsSync(marker)).toBe(false);
    const record = harness.host.list().find((item) => item.id === 'p1');
    // 被叫停不是一次失败。
    expect(record?.status).toBe('stopped');
    expect(record?.reason).toBe('已取消');
  }, 20_000);

  it('取消一个没在跑的插件如实返回 false，不抛异常', async () => {
    const harness = makeHost([fixture({ id: 'p1', argv: exitsWith(0) })]);

    expect(await harness.host.stop('p1')).toBe(false);
  });

  it('取消一个根本不存在的插件同样返回 false', async () => {
    const harness = makeHost([fixture({ id: 'p1', argv: exitsWith(0) })]);

    expect(await harness.host.stop('查无此插件')).toBe(false);
  });
});

describe('插件宿主：数得清', () => {
  it('没激活过的插件如实列成 idle，且带得出它自己的标识', () => {
    const harness = makeHost([
      fixture({ id: 'a', argv: exitsWith(0) }),
      fixture({ id: 'b', argv: exitsWith(0) }),
    ]);

    expect(harness.host.list()).toEqual([
      { id: 'a', status: 'idle' },
      { id: 'b', status: 'idle' },
    ]);
  });

  it('在飞的插件记着是哪个运行时实例握着它', async () => {
    const harness = makeHost([
      fixture({ id: 'p1', argv: writesAfter(path.join(makeRoot(), 'never'), 8_000) }),
    ]);

    harness.host.activate('onToolCall');
    await waitFor(() => statusOf(harness.host, 'p1') === 'running');

    expect(harness.host.list().find((record) => record.id === 'p1')?.lifecycleId).toBe('life-1');
    await harness.host.stopAll();
  }, 20_000);
});

describe('插件宿主：重启后是孤儿', () => {
  it('写着 running、但持有者不是当前实例的插件即孤儿', () => {
    const records: readonly PluginRecord[] = [
      { id: 'p1', status: 'running', lifecycleId: 'life-old' },
      { id: 'p2', status: 'running', lifecycleId: 'life-new' },
      { id: 'p3', status: 'failed', lifecycleId: 'life-old', reason: '崩了' },
      // 没记持有者就是没记：判不出孤儿时不许猜。
      { id: 'p4', status: 'running' },
    ];

    expect(orphanPluginsOf(records, 'life-new').map((record) => record.id)).toEqual(['p1']);
  });

  it('一个进程里在飞的插件，换个实例标识来看就是孤儿', async () => {
    const harness = makeHost([
      fixture({ id: 'p1', argv: writesAfter(path.join(makeRoot(), 'never'), 8_000) }),
    ]);

    harness.host.activate('onToolCall');
    await waitFor(() => statusOf(harness.host, 'p1') === 'running');

    expect(orphanPluginsOf(harness.host.list(), 'life-1')).toEqual([]);
    expect(orphanPluginsOf(harness.host.list(), 'life-2').map((record) => record.id)).toEqual([
      'p1',
    ]);
    await harness.host.stopAll();
  }, 20_000);
});

// ── 入口解析 ──────────────────────────────────────────────────────────────

describe('插件入口解析', () => {
  it('入口相对包根解析成绝对路径', () => {
    const installed = fixture({ id: 'p1', argv: [] }).installed;

    expect(pluginEntryArgv(installed)).toEqual([path.join(packageRoot, 'dist/index.js')]);
  });

  it('入口指向包外时拒绝 —— 那是拿别人的可执行文件冒充插件', () => {
    const base = fixture({ id: 'p1', argv: [] }).installed;
    const escaped: InstalledPlugin = {
      ...base,
      manifest: { ...base.manifest, entry: '../../../bin/sh' },
    };

    expect(() => pluginEntryArgv(escaped)).toThrow(PluginError);
    expect(() => pluginEntryArgv(escaped)).toThrow(/包根/);
  });
});

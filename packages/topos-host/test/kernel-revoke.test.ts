/**
 * **停用一个内核级插件：把一次点头收回去。**
 *
 * 此前整条链上只有 `approve`——账本、`PluginTrustStore`、控制面、插件页，一处撤销
 * 的路都没有。而这一档插件与 core **同进程、同权限、不受沙箱限制**（`import` 进去
 * 那一刻它就能读到这台机器上的凭证、也能改运行时本身），「装上了就再也拿不下来」
 * 意味着用户对一段自己已经不再信任的代码毫无办法。
 *
 * ## 停用做得到什么、做不到什么
 *
 * 做得到的，判据都在这份用例里：账本上那条记录没了（下次启动重新走闸）、列表回到
 * 「未确认」、**下一次运行起模型手上就没有它的工具了**、它注册进进程级表的拦截器
 * 与事件投影被摘掉。
 *
 * 做不到的一样写在这里：**已经 import 的代码卸不掉**。ESM 的模块表按 URL 缓存，
 * 那个包的顶层已经跑过（这份用例里就是它写下的那个标记文件），它起过的定时器、
 * 打开的句柄、改过的全局对象都还在。提示词节同理——`openWorkspaceContext` 那一刻
 * 就定死了（与 `PLUGIN_PROMPT_DEFERRED` 是同一件事的两个方向）。这两样要重启才
 * 彻底清除，而界面必须如实说出来，不许假装"已彻底移除"。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { confirmKernelPlugin } from '@/kernel-trust.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'recording',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 顶层标记落**包外**：落在包里会把内容摘要改掉，刚批过的插件下一秒变成"内容变了"。 */
function importedMark(home: string, id: string): string {
  return path.join(home, `imported-${id}.txt`);
}

function plantPlugin(home: string, id: string, toolName: string): string {
  const root = path.join(home, 'plugins', id);
  mkdirSync(root, { recursive: true });
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: id,
      version: '1.0.0',
      toposKernel: { entry: 'index.mjs', registers: { tools: [toolName], control: ['echo'] } },
    }),
  );
  writeFileSync(
    path.join(root, 'index.mjs'),
    "import { writeFileSync } from 'node:fs';\n" +
      `writeFileSync(${JSON.stringify(importedMark(home, id))}, 'ran');\n` +
      'export function activate(registry) {\n' +
      '  registry.addControlMethod({ name: "echo", run: (_context, params) => params });\n' +
      '  registry.addToolExtension(() => [\n' +
      '    {\n' +
      `      name: '${toolName}',\n` +
      "      description: '插件自带的检索工具',\n" +
      "      inputSchema: { type: 'object', properties: {}, required: [] },\n" +
      "      execute: async () => ({ ok: true, output: '' }),\n" +
      '    },\n' +
      '  ]);\n' +
      '}\n',
  );
  return root;
}

interface KernelRow {
  readonly id: string;
  readonly digest: string;
  readonly state: string;
  readonly loaded: boolean;
}

async function call(host: ToposHost, method: string, params?: Record<string, unknown>) {
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method,
    ...(params === undefined ? {} : { params }),
  });
}

async function listKernel(host: ToposHost): Promise<{ plugins: readonly KernelRow[] }> {
  const response = (await call(host, 'plugin.kernel.list')) as {
    result?: { plugins: readonly KernelRow[] };
  };
  return response.result as { plugins: readonly KernelRow[] };
}

function deskOptions(box: { host?: ToposHost }): { pluginTrust: ToposHost['pluginTrust'] } {
  return {
    pluginTrust: async (request) => confirmKernelPlugin(box.host as ToposHost, request),
  };
}

/** 跑一轮，把这一次真的发给模型的工具名取出来。 */
async function toolNamesOf(
  host: ToposHost,
  transport: ModelTransport & { readonly requests: TransportRequest[] },
  sessionId: string,
): Promise<readonly string[]> {
  const before = transport.requests.length;
  await host.createSession(sessionId, 'w1');
  await host.submit(sessionId, '干点活', 'workspace-write');
  await new Promise<void>((resolve) => {
    const stop = host.onEnvelope((envelope) => {
      if (envelope.type === 'status' && envelope.phase === 'idle') {
        stop();
        resolve();
      }
    });
  });
  return (transport.requests[before]?.tools ?? []).map((tool) => tool.name);
}

describe('停用：账本与列表', () => {
  it('撤销信任后控制贡献立即消失，不等重启', async () => {
    const box: { host?: ToposHost } = {};
    await withHost(
      async (host) => {
        box.host = host;
        const [row] = (await listKernel(host)).plugins;
        await call(host, 'plugin.kernel.approve', { id: 'acme', digest: row?.digest });
        const before = await call(host, 'acme.echo', { value: 1 });
        expect('result' in before && before.result).toEqual({ value: 1 });
        await call(host, 'plugin.kernel.revoke', { id: 'acme' });
        const after = await call(host, 'acme.echo', {});
        expect('error' in after && after.error.code).toBe(-32601);
      },
      {
        seed: (home) => void plantPlugin(home, 'acme', 'acme_search'),
        ...deskOptions(box),
        onPluginNotice: () => undefined,
      },
    );
  });
  it('撤销之后账本里没有那条记录了——下次启动重新停在闸前', async () => {
    const box: { host?: ToposHost } = {};
    await withHost(
      async (host, home) => {
        box.host = host;
        const [row] = (await listKernel(host)).plugins;
        await call(host, 'plugin.kernel.approve', { id: 'acme', digest: row?.digest });

        await call(host, 'plugin.kernel.revoke', { id: 'acme' });

        const ledger = JSON.parse(
          readFileSync(path.join(home, 'users', 'plugin-trust.json'), 'utf8'),
        ) as { records: { id: string }[] };
        expect(ledger.records).toEqual([]);
      },
      {
        seed: (home) => void plantPlugin(home, 'acme', 'acme_search'),
        ...deskOptions(box),
        onPluginNotice: () => undefined,
      },
    );
  });

  it('撤销之后列表说它没批过、也没装上', async () => {
    const box: { host?: ToposHost } = {};
    await withHost(
      async (host) => {
        box.host = host;
        const [row] = (await listKernel(host)).plugins;
        await call(host, 'plugin.kernel.approve', { id: 'acme', digest: row?.digest });

        await call(host, 'plugin.kernel.revoke', { id: 'acme' });

        expect((await listKernel(host)).plugins[0]).toEqual(
          expect.objectContaining({ state: 'unknown', loaded: false }),
        );
      },
      {
        seed: (home) => void plantPlugin(home, 'acme', 'acme_search'),
        ...deskOptions(box),
        onPluginNotice: () => undefined,
      },
    );
  });

  it('撤一个没批过的：幂等，不当错误', async () => {
    const box: { host?: ToposHost } = {};
    await withHost(
      async (host) => {
        box.host = host;

        const response = (await call(host, 'plugin.kernel.revoke', { id: 'acme' })) as {
          error?: unknown;
        };

        expect(response.error).toBeUndefined();
      },
      {
        seed: (home) => void plantPlugin(home, 'acme', 'acme_search'),
        ...deskOptions(box),
        onPluginNotice: () => undefined,
      },
    );
  });

  it('撤一个盘上根本没有的，说得出下一步——而不是一句"失败了"', async () => {
    await withHost(
      async (host) => {
        const response = (await call(host, 'plugin.kernel.revoke', { id: 'nope' })) as {
          error?: { message?: string };
        };

        // 判据是**这句话指得出一个此刻做得到的动作**，不是它逐字写了什么。
        expect(response.error?.message ?? '').toContain('nope');
      },
      { seed: (home) => void plantPlugin(home, 'acme', 'acme_search') },
    );
  });
});

describe('删除插件包', () => {
  it('卸下当前贡献、撤销授信并删除受管目录', async () => {
    const box: { host?: ToposHost } = {};
    await withHost(
      async (host, home) => {
        box.host = host;
        const [row] = (await listKernel(host)).plugins;
        await call(host, 'plugin.kernel.approve', { id: 'acme', digest: row?.digest });

        const removed = await call(host, 'plugin.kernel.remove', { id: 'acme' });

        expect(removed).toMatchObject({
          result: { id: 'acme', removed: true, wasLoaded: true, restartRequired: true },
        });
        expect(existsSync(path.join(home, 'plugins', 'acme'))).toBe(false);
        expect((await listKernel(host)).plugins).toEqual([]);
        const ledger = JSON.parse(
          readFileSync(path.join(home, 'users', 'plugin-trust.json'), 'utf8'),
        ) as { records: { id: string }[] };
        expect(ledger.records).toEqual([]);
      },
      {
        seed: (home) => void plantPlugin(home, 'acme', 'acme_search'),
        ...deskOptions(box),
        onPluginNotice: () => undefined,
      },
    );
  });

  it('清单已经损坏的插件仍然删得掉', async () => {
    await withHost(
      async (host, home) => {
        const before = await listKernel(host);
        expect(before.plugins).toEqual([]);

        const removed = await call(host, 'plugin.kernel.remove', { id: 'broken' });

        expect(removed).toMatchObject({ result: { id: 'broken', removed: true } });
        expect(existsSync(path.join(home, 'plugins', 'broken'))).toBe(false);
      },
      {
        seed: (home) => {
          const root = path.join(home, 'plugins', 'broken');
          mkdirSync(root, { recursive: true });
          writeFileSync(path.join(root, 'package.json'), '{这不是 JSON');
        },
      },
    );
  });
});

/**
 * **两条竞态，各自一条用例。**
 *
 * 停用是一道安全闸，而它最坏的失效形态是「点了停用但其实没停」。两种失效都发生在
 * 「装配在飞时点停用」这个窗口里，而窗口是**造出来的，不是等出来的**：`pluginTrust`
 * 是 `withHost` 上的可注入接缝，把装配停在它里面，两条链的相对时机就完全可控。
 *
 * 第一版找错了杠杆——试图控制**撤销**那一侧的时机，于是只能赌，两版变异都杀不死。
 * 可控的接缝在**装配**那一侧。
 */
function parkedGate(): {
  readonly parked: Promise<void>;
  readonly release: () => void;
  readonly arrive: () => void;
  readonly held: Promise<void>;
} {
  let arrive = (): void => undefined;
  let release = (): void => undefined;
  const parked = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { parked, release: () => release(), arrive: () => arrive(), held };
}

/** 让出几个宏任务。**只用于排布，不用于断言**——判据在最后那几行。 */
async function letOthersRun(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    // eslint-disable-next-line no-await-in-loop -- 就是要一轮一轮地让出去。
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

describe('装配在飞时点停用', () => {
  it('撤销不会被那一轮装配把工具写回去', async () => {
    const transport = recordingTransport();
    const box: { host?: ToposHost } = {};
    const gate = parkedGate();
    await withHost(
      async (host) => {
        box.host = host;
        await provisionModel(host);
        await openWorkspace(host);
        // 先把全量那一轮兑现掉，否则最后那次断言会另起一轮装配，把判据搅浑。
        await toolNamesOf(host, transport, 's0');
        const [row] = (await listKernel(host)).plugins;

        const approving = call(host, 'plugin.kernel.approve', { id: 'acme', digest: row?.digest });
        // 装配已经放行了那次点头，**还没把工具写进 state**——正是那个窗口。
        await gate.parked;
        const revoking = call(host, 'plugin.kernel.revoke', { id: 'acme' });
        await letOthersRun();
        gate.release();
        await Promise.all([approving, revoking]);

        expect(await toolNamesOf(host, transport, 's1')).not.toContain('acme_search');
        /*
         * **账本那一面也得断言。**
         *
         * 只看工具表的话，这条用例对「撤账本排进队列」那一半没有区分力——把
         * `await revokeLedger()` 挪回 `enqueue` 之外，它照样绿（实测）。而那正是
         * 这次要堵的第二种失效：`gate` 已经拿到 `true`，紧接着
         * `plugin/loader.ts` 的 `trust.approve(record)` 把记录写回账本，于是
         * **进程里摘干净了、账本却说 trusted，重启之后它照常载入**。
         */
        expect((await listKernel(host)).plugins[0]).toEqual(
          expect.objectContaining({ state: 'unknown', loaded: false }),
        );
      },
      {
        transport,
        seed: (home) => void plantPlugin(home, 'acme', 'acme_search'),
        pluginTrust: async (request) => {
          const ok = await confirmKernelPlugin(box.host as ToposHost, request);
          if (!ok) {
            return ok;
          }
          gate.arrive();
          await gate.held;
          return ok;
        },
        onPluginNotice: () => undefined,
      },
    );
  });

  it('撤销也不会被那一轮装配把账本记录写回去', async () => {
    const transport = recordingTransport();
    const box: { host?: ToposHost } = {};
    const gate = parkedGate();
    let asked = 0;
    await withHost(
      async (host) => {
        box.host = host;
        await provisionModel(host);
        await openWorkspace(host);
        await toolNamesOf(host, transport, 's0');
        const [row] = (await listKernel(host)).plugins;

        const approving = call(host, 'plugin.kernel.approve', { id: 'acme', digest: row?.digest });
        // 这一次停在**授信被问之前**：那次待兑现的许可还在 `staged` 里。
        await gate.parked;
        const revoking = call(host, 'plugin.kernel.revoke', { id: 'acme' });
        await letOthersRun();
        gate.release();
        await Promise.all([approving, revoking]);

        expect((await listKernel(host)).plugins[0]).toEqual(
          expect.objectContaining({ state: 'unknown', loaded: false }),
        );
      },
      {
        transport,
        seed: (home) => void plantPlugin(home, 'acme', 'acme_search'),
        /*
         * **只停第二轮**。全量那一轮（`toolNamesOf(s0)` 触发的）也会问一次授信，
         * 无条件停在这里的话，测试自己就先卡死了——第一版正是这么超时的。
         * 第二轮才是 `approve` 起的那一次，也才是要造的那个窗口。
         */
        pluginTrust: async (request) => {
          asked += 1;
          if (asked > 1) {
            gate.arrive();
            await gate.held;
          }
          return confirmKernelPlugin(box.host as ToposHost, request);
        },
        onPluginNotice: () => undefined,
      },
    );
  });
});

describe('停用之后还能重新批准装回来', () => {
  /**
   * **这是新功能最显然的回路，而它踩在一条已知的雷上。**
   *
   * `kernel-plugins.ts` 文件头明写：`activate` 里那些注册大多重名即抛，装第二次的
   * 现象是所有插件集体 `PLUGIN_LOAD_FAILED`。`revokeKernelPluginContributions` 刻意
   * `state.loaded.delete(pluginId)`，正是为了让重新批准装得回来——那一下同时把上面
   * 那条警告说的路重新打开。`disposePlugin` 已经把进程级表里的旧注册摘掉，所以
   * 重新 `activate` 不会撞名；但那是推断，这条用例是证据。
   */
  it('撤销之后重新批准，工具回到模型的工具表里', async () => {
    const transport = recordingTransport();
    const box: { host?: ToposHost } = {};
    await withHost(
      async (host) => {
        box.host = host;
        await provisionModel(host);
        await openWorkspace(host);
        const [row] = (await listKernel(host)).plugins;
        await call(host, 'plugin.kernel.approve', { id: 'acme', digest: row?.digest });
        await call(host, 'plugin.kernel.revoke', { id: 'acme' });
        expect(await toolNamesOf(host, transport, 's1')).not.toContain('acme_search');

        const [again] = (await listKernel(host)).plugins;
        expect(again?.state).toBe('unknown');
        await call(host, 'plugin.kernel.approve', { id: 'acme', digest: again?.digest });

        expect(await toolNamesOf(host, transport, 's2')).toContain('acme_search');
      },
      {
        transport,
        seed: (home) => void plantPlugin(home, 'acme', 'acme_search'),
        ...deskOptions(box),
        onPluginNotice: () => undefined,
      },
    );
  });
});

describe('停用：这个进程里当场生效', () => {
  it('撤销之后，下一次运行的工具表里没有它贡献的工具', async () => {
    const transport = recordingTransport();
    const box: { host?: ToposHost } = {};
    await withHost(
      async (host) => {
        box.host = host;
        await provisionModel(host);
        await openWorkspace(host);
        const [row] = (await listKernel(host)).plugins;
        await call(host, 'plugin.kernel.approve', { id: 'acme', digest: row?.digest });
        expect(await toolNamesOf(host, transport, 's1')).toContain('acme_search');

        await call(host, 'plugin.kernel.revoke', { id: 'acme' });

        expect(await toolNamesOf(host, transport, 's2')).not.toContain('acme_search');
      },
      {
        transport,
        seed: (home) => void plantPlugin(home, 'acme', 'acme_search'),
        ...deskOptions(box),
        onPluginNotice: () => undefined,
      },
    );
  });

  it('只撤这一个：同一轮装起来的另一个包，工具一件不少', async () => {
    const transport = recordingTransport();
    const box: { host?: ToposHost } = {};
    await withHost(
      async (host) => {
        box.host = host;
        await provisionModel(host);
        await openWorkspace(host);
        for (const row of (await listKernel(host)).plugins) {
          // eslint-disable-next-line no-await-in-loop -- 批准是串行的一道闸，逐个点头正是它的形状。
          await call(host, 'plugin.kernel.approve', { id: row.id, digest: row.digest });
        }
        expect(await toolNamesOf(host, transport, 's1')).toEqual(
          expect.arrayContaining(['acme_search', 'other_search']),
        );

        await call(host, 'plugin.kernel.revoke', { id: 'acme' });

        const after = await toolNamesOf(host, transport, 's2');
        expect(after).not.toContain('acme_search');
        expect(after).toContain('other_search');
      },
      {
        transport,
        seed: (home) => {
          plantPlugin(home, 'acme', 'acme_search');
          plantPlugin(home, 'other', 'other_search');
        },
        ...deskOptions(box),
        onPluginNotice: () => undefined,
      },
    );
  });

  /**
   * **说不到的那一半也要有判据。**
   *
   * 停用不等于卸载：那个包的顶层代码已经跑过（标记文件就是它写的），ESM 模块表按
   * URL 缓存，本进程里拿不出来。这条断言钉住的是"我们没有假装它没跑过"——界面上
   * 那句话必须据实说重启后才彻底清除，而不是给用户一个已经清干净的假象。
   */
  it('已经 import 的代码仍在本进程里：这一半只有重启才清得掉', async () => {
    const box: { host?: ToposHost } = {};
    await withHost(
      async (host, home) => {
        box.host = host;
        const [row] = (await listKernel(host)).plugins;
        await call(host, 'plugin.kernel.approve', { id: 'acme', digest: row?.digest });

        await call(host, 'plugin.kernel.revoke', { id: 'acme' });

        expect(existsSync(importedMark(home, 'acme'))).toBe(true);
      },
      {
        seed: (home) => void plantPlugin(home, 'acme', 'acme_search'),
        ...deskOptions(box),
        onPluginNotice: () => undefined,
      },
    );
  });
});

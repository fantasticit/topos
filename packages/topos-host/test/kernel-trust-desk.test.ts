/**
 * **桌面这一屏的确认通道**：插件页问「盘上有什么、哪些我批过」，用户点头，
 * 落账本，当场把它接进这个进程。
 *
 * ## 这条通道刻意不是 agent 的 `ask`
 *
 * 两条理由各自单独就足够（全文在 core 的 `PluginTrustPrompt` 上）：时序上那条通道
 * 要等一次运行的应答通道建起来才存在，而插件加载必须在造 agent 之前；更根本的是
 * 这道闸防的正是"模型给自己装了个插件"，让被防的一方参与自己的准入流程等于把
 * 审批器交给申请人。所以它走的是控制面自己的两条方法，与会话事件毫无关系。
 *
 * ## 判据落在能观测到的事实上
 *
 * 「有没有被 import」用插件顶层写下的标记文件来判——那是这条链上唯一无法被
 * 替身伪造的事实；「工具有没有进模型请求」落在传输层收到的那一份上。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { confirmKernelPlugin } from '@/kernel-trust.js';
import { createDesktopHost } from '@/main.js';

import { openWorkspace, provisionModel, tempHome, withHost } from './support.js';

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

/**
 * 在 `<home>/plugins/<id>/` 下种一个**真能被 import** 的内核插件。
 *
 * 顶层写一个标记文件：这样"它到底被拉进这个进程没有"是一条读得出来的事实，
 * 而不是靠"注册表里有没有东西"去反推。**标记落在包外**——落在包里的话它自己
 * 会把内容摘要改掉，于是刚批过的插件下一秒就变成"内容变了"。
 */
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
      toposKernel: {
        entry: 'index.mjs',
        registers: {
          tools: [toolName],
          interceptors: [{ id: 'before-model', order: 110 }],
        },
      },
    }),
  );
  writeFileSync(
    path.join(root, 'index.mjs'),
    "import { writeFileSync } from 'node:fs';\n" +
      `writeFileSync(${JSON.stringify(importedMark(home, id))}, 'ran');\n` +
      'export function activate(registry) {\n' +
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
  readonly root: string;
  readonly digest: string;
  readonly state: string;
  readonly approvedDigest?: string;
  readonly loaded: boolean;
  readonly registers: { readonly tools: readonly string[] };
}

interface KernelListing {
  readonly plugins: readonly KernelRow[];
  readonly rejected: readonly { readonly id: string; readonly error: string }[];
}

async function call(host: ToposHost, method: string, params?: Record<string, unknown>) {
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method,
    ...(params === undefined ? {} : { params }),
  });
}

async function listKernel(host: ToposHost): Promise<KernelListing> {
  const response = (await call(host, 'plugin.kernel.list')) as { result?: KernelListing };
  return response.result as KernelListing;
}

/** 桌面这条通道**照产线那样接**：`main.ts` 注入的就是 `confirmKernelPlugin`。 */
function deskOptions(box: { host?: ToposHost }): { pluginTrust: ToposHost['pluginTrust'] } {
  return {
    pluginTrust: async (request) => confirmKernelPlugin(box.host as ToposHost, request),
  };
}

describe('插件页的待批列表：摆事实，一行插件代码都不跑', () => {
  it('列出盘上的候选，带来源目录、内容摘要与它声明要注册的名字', async () => {
    await withHost(
      async (host) => {
        const listing = await listKernel(host);

        expect(listing.plugins).toEqual([
          expect.objectContaining({
            id: 'acme',
            root: expect.stringContaining(path.join('plugins', 'acme')),
            digest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
            state: 'unknown',
            loaded: false,
          }),
        ]);
        expect(listing.plugins[0]?.registers.tools).toEqual(['acme_search']);
      },
      { seed: (home) => void plantPlugin(home, 'acme', 'acme_search') },
    );
  });

  it('列一遍不等于装一遍：插件的顶层代码一次都没跑过', async () => {
    await withHost(
      async (host, home) => {
        await listKernel(host);

        expect(existsSync(importedMark(home, 'acme'))).toBe(false);
      },
      { seed: (home) => void plantPlugin(home, 'acme', 'acme_search') },
    );
  });

  it('清单坏掉的那些照样列出来并说明坏在哪：看不见就修不动', async () => {
    await withHost(
      async (host) => {
        const listing = await listKernel(host);

        expect(listing.rejected).toEqual([
          expect.objectContaining({ id: 'broken', error: expect.stringContaining('registers') }),
        ]);
      },
      {
        seed: (home) => {
          const root = path.join(home, 'plugins', 'broken');
          mkdirSync(root, { recursive: true });
          writeFileSync(
            path.join(root, 'package.json'),
            JSON.stringify({ name: 'broken', version: '1.0.0', toposKernel: { entry: 'i.mjs' } }),
          );
        },
      },
    );
  });
});

describe('桌面确认：批准落账本，当场接进这个进程', () => {
  it('批准之后它真的被 import，贡献的工具出现在模型这一次的工具表里', async () => {
    const transport = recordingTransport();
    const box: { host?: ToposHost } = {};
    await withHost(
      async (host, home) => {
        box.host = host;
        await provisionModel(host);
        await openWorkspace(host);
        const [row] = (await listKernel(host)).plugins;

        await call(host, 'plugin.kernel.approve', { id: 'acme', digest: row?.digest });

        expect(existsSync(importedMark(home, 'acme'))).toBe(true);
        await host.createSession('s1', 'w1');
        await host.submit('s1', '干点活', 'workspace-write');
        await new Promise<void>((resolve) => {
          const stop = host.onEnvelope((envelope) => {
            if (envelope.type === 'status' && envelope.phase === 'idle') {
              stop();
              resolve();
            }
          });
        });
        expect((transport.requests[0]?.tools ?? []).map((tool) => tool.name)).toContain(
          'acme_search',
        );
      },
      {
        transport,
        seed: (home) => void plantPlugin(home, 'acme', 'acme_search'),
        ...deskOptions(box),
        onPluginNotice: () => undefined,
      },
    );
  });

  it('批准落进与命令行共用的那份账本，记的是这一份内容的摘要', async () => {
    const box: { host?: ToposHost } = {};
    await withHost(
      async (host, home) => {
        box.host = host;
        const [row] = (await listKernel(host)).plugins;

        await call(host, 'plugin.kernel.approve', { id: 'acme', digest: row?.digest });

        const ledger = JSON.parse(
          readFileSync(path.join(home, 'users', 'plugin-trust.json'), 'utf8'),
        ) as { records: { id: string; digest: string; registers: { tools: string[] } }[] };
        expect(ledger.records).toEqual([
          expect.objectContaining({ id: 'acme', digest: row?.digest }),
        ]);
        expect(ledger.records[0]?.registers.tools).toEqual(['acme_search']);
      },
      {
        seed: (home) => void plantPlugin(home, 'acme', 'acme_search'),
        ...deskOptions(box),
        onPluginNotice: () => undefined,
      },
    );
  });

  it('批过之后列表说它已经批过、已经装上了', async () => {
    const box: { host?: ToposHost } = {};
    await withHost(
      async (host) => {
        box.host = host;
        const [row] = (await listKernel(host)).plugins;
        await call(host, 'plugin.kernel.approve', { id: 'acme', digest: row?.digest });

        const after = await listKernel(host);

        expect(after.plugins[0]).toEqual(
          expect.objectContaining({ state: 'trusted', loaded: true }),
        );
      },
      {
        seed: (home) => void plantPlugin(home, 'acme', 'acme_search'),
        ...deskOptions(box),
        onPluginNotice: () => undefined,
      },
    );
  });

  it('批的是内容不是名字：卡片上那份摘要与磁盘对不上就一个字节都不加载', async () => {
    const box: { host?: ToposHost } = {};
    await withHost(
      async (host, home) => {
        box.host = host;

        const response = (await call(host, 'plugin.kernel.approve', {
          id: 'acme',
          digest: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
        })) as { error?: { message: string } };

        expect(response.error?.message).toEqual(expect.stringContaining('acme'));
        expect(existsSync(importedMark(home, 'acme'))).toBe(false);
        expect(existsSync(path.join(home, 'users', 'plugin-trust.json'))).toBe(false);
      },
      {
        seed: (home) => void plantPlugin(home, 'acme', 'acme_search'),
        ...deskOptions(box),
        onPluginNotice: () => undefined,
      },
    );
  });

  /**
   * **贴着 `import` 的那一道**：加载器算出摘要之后再核一次。
   *
   * 与 `plugin.kernel.approve` 里那次核对不是同一件事——那一次挡的是"用户看卡片
   * 的这段时间里目录被改过"，这一次挡的是"从那次核对到真的 import 之间被改过"。
   * 中间那段窗口很短，但 `import()` 恰恰发生在它之后，所以这一道才是最后一道。
   *
   * 用注入的确认通道当观测点：那是这条链上唯一能在"许可已挂上、加载还没走完"
   * 那一刻插进去的地方。
   */
  it('摘要在贴着 import 的那一道再核一次：对不上就说不', async () => {
    const box: { host?: ToposHost } = {};
    let tampered: boolean | undefined;
    await withHost(
      async (host) => {
        box.host = host;
        const [row] = (await listKernel(host)).plugins;

        await call(host, 'plugin.kernel.approve', { id: 'acme', digest: row?.digest });
      },
      {
        seed: (home) => void plantPlugin(home, 'acme', 'acme_search'),
        pluginTrust: async (request) => {
          const host = box.host as ToposHost;
          tampered = await confirmKernelPlugin(host, { ...request, digest: `${request.digest}x` });
          return false;
        },
        onPluginNotice: () => undefined,
      },
    );

    expect(tampered).toBe(false);
  });

  it('批准走完之后那次许可不留过夜：装配没走到它时也一样作废', async () => {
    const box: { host?: ToposHost } = {};
    await withHost(
      async (host) => {
        box.host = host;
        const [row] = (await listKernel(host)).plugins;
        await call(host, 'plugin.kernel.approve', { id: 'acme', digest: row?.digest });

        const again = await confirmKernelPlugin(host, {
          id: 'acme',
          root: row?.root as string,
          digest: row?.digest as string,
          registers: {
            tools: ['acme_search'],
            events: [],
            interceptors: [],
            experts: [],
            ui: [],
            prompts: [],
            commands: [],
            connectors: [],
          },
        });

        expect(again).toBe(false);
      },
      {
        seed: (home) => void plantPlugin(home, 'acme', 'acme_search'),
        ...deskOptions(box),
        onPluginNotice: () => undefined,
      },
    );
  });

  it('没人在插件页上点过头时这条通道一律说不，磁盘上放个包不等于它能跑', async () => {
    const transport = recordingTransport();
    const box: { host?: ToposHost } = {};
    await withHost(
      async (host, home) => {
        box.host = host;
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        await host.submit('s1', '干点活', 'workspace-write');
        await new Promise<void>((resolve) => {
          const stop = host.onEnvelope((envelope) => {
            if (envelope.type === 'status' && envelope.phase === 'idle') {
              stop();
              resolve();
            }
          });
        });

        expect(existsSync(importedMark(home, 'acme'))).toBe(false);
        expect((transport.requests[0]?.tools ?? []).map((tool) => tool.name)).not.toContain(
          'acme_search',
        );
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

/**
 * **`main.ts` 真的把这条通道接上了。**
 *
 * 这条守的是本仓吃过一次的那种账：整条链完整、有用例、有导出，而组合根一个字
 * 都没接。删掉 `createDesktopHost` 里的 `pluginTrust` 那一行，批准会退回
 * `PLUGIN_UNTRUSTED`——账本上不会多出任何一条。
 */
describe('桌面组合根：main.ts 注入的就是这条通道', () => {
  it('从 createDesktopHost 造出来的宿主，批准一次就能把记录落进账本', async () => {
    const home = await tempHome();
    const host = createDesktopHost({ home, userId: 'local' });
    try {
      plantPlugin(home, 'acme', 'acme_search');
      const [row] = (await listKernel(host)).plugins;

      await call(host, 'plugin.kernel.approve', { id: 'acme', digest: row?.digest });

      expect(existsSync(path.join(home, 'users', 'plugin-trust.json'))).toBe(true);
    } finally {
      host.dispose();
    }
  });
});

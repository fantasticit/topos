/**
 * **桌面宿主这一侧的最后一块：插件贡献的提示词目录到底进没进 `promptDirs`。**
 *
 * 标志那一半已经通了（`plugin-prompt-flag.test.ts`）。这一份守的是目录那一半，
 * 以及**目录这一半天生带着的一个降级**——两者的失败形态刚好相反：
 *
 *  - 目录进了、标志没声明 → `assemblePrompt` 对 `when:` 抛 `UNKNOWN_FLAG`，整轮当场红；
 *  - **目录没进、标志声明了 → 一个字都不报**：那一节压根不在装配面里，模型手上少了
 *    一整段正文，而插件页上那个包好好地写着"已加载"。
 *
 * 后一条正是本文件存在的理由，也是那条**裁决**的现场：桌面端的工作区在插件装配
 * **之前**就被打开并缓存了（客户端进门第一件事 `workspace.list` 会把每个工作区都开
 * 一遍），而 `promptDirs` 在 `openWorkspaceContext` 那一刻就定死。于是「第二轮批准的
 * 插件，它的提示词节对已开工作区不生效」——`topos-plugin-open-surface` design 第五节
 * 已经批过这一条。本轮的处置是**明说，不假装生效**。
 *
 * ## 判据为什么是"模型收到的正文"而不是"数组里有没有那个字符串"
 *
 * 目录进了数组不等于那一节真的装得进来：节 id 前缀闸、order 区间闸、`thirdParty`
 * 标记三道闸都在 `openWorkspaceContext` 内部，任何一道拦下都不会有人报错。唯一
 * 说得出"这一节真的到了模型手上"的观察点，是那次请求里的系统消息。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import type { ToposHost } from '@/host.js';
import { kernelPluginPromptFlagsOf, workspacePromptDirs } from '@/kernel-plugins.js';

import { openWorkspace, provisionModel, withHost } from './support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from './synthetic-plugin.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 这个包的 id 刻意不带作用域：净化规则那条线上另有工作在改，本文件不去蹭它。 */
const PLUGIN_ID = 'acme-brief';
/** 与 `pluginSectionIdPrefix(PLUGIN_ID)` 对齐：非字母数字一律换成下划线。 */
const SECTION_ID = 'acme_brief.brief';
const PLUGIN_FLAG = 'plugin.acme_brief';
const BODY = '插件自带的那一节正文：只有当它的目录真的进了装配面时才会出现。';

function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'recording',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/**
 * 种一个**只贡献一个提示词目录**的内核插件。
 *
 * 一件工具都不带是有意的：本文件要问的就是"提示词那一档单独走得通吗"。工具那条路
 * 早就通了，混进来只会让失败信息指向别处。
 *
 * `order: 61` 落在插件专用区间 [50, 89] 内；节 id 带 `acme_brief.` 前缀——两道闸都在
 * `openWorkspaceContext` 内部，任一处不合规的现象都是"这一节静静地不见了"。
 */
function plantPromptPlugin(home: string): void {
  const root = path.join(home, 'plugins', PLUGIN_ID);
  mkdirSync(path.join(root, 'prompts'), { recursive: true });
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: PLUGIN_ID,
      version: '1.0.0',
      type: 'module',
      toposKernel: {
        entry: 'index.mjs',
        registers: { prompts: [{ id: SECTION_ID, order: 61, when: PLUGIN_FLAG }] },
      },
    }),
  );
  writeFileSync(
    path.join(root, 'index.mjs'),
    "export function activate(registry) {\n  registry.addPromptDirectory({ dir: 'prompts' });\n}\n",
  );
  writeFileSync(
    path.join(root, 'prompts', '61-brief.md'),
    `---\nid: ${SECTION_ID}\norder: 61\nwhen: ${PLUGIN_FLAG}\n---\n\n${BODY}\n`,
  );
}

/** 跑一轮真运行——判据落在这次请求的系统消息上。 */
async function runOnce(host: ToposHost, sessionId: string, workspaceId: string): Promise<void> {
  await host.createSession(sessionId, workspaceId);
  await host.submit(sessionId, '干点活', 'workspace-write');
  await new Promise<void>((resolve) => {
    const stop = host.onEnvelope((envelope) => {
      if (envelope.type === 'status' && envelope.phase === 'idle') {
        stop();
        resolve();
      }
    });
  });
}

function systemTextOf(requests: readonly TransportRequest[]): string {
  return JSON.stringify(requests[0]?.messages.find((message) => message.role === 'system') ?? {});
}

/** 真实工作区装配结果里，哪些目录来自本次那个插件。判据是路径，不是数组下标。 */
function pluginDirsOf(dirs: readonly { readonly dir: string }[]): readonly string[] {
  const suffix = path.join('plugins', PLUGIN_ID, 'prompts');
  return dirs.map((one) => one.dir).filter((dir) => dir.endsWith(suffix));
}

function promptDeferralMessages(notices: readonly string[]): readonly string[] {
  return notices
    .filter((line) => line.includes('PLUGIN_PROMPT_DEFERRED'))
    .map((line) => line.slice(line.indexOf('：') + 1));
}

describe('装配之后才打开的工作区：插件的提示词目录拼得进去', () => {
  it('那一节的正文真的到了模型手上', async () => {
    const transport = recordingTransport();
    await withHost(
      async (host) => {
        await provisionModel(host);
        /*
         * **先装插件，再开工作区**——产线上这一步由第一次运行触发，而用户此后新建
         * 一个工作区（或切到一个还没开过的工作区）走的正是这条时序。
         */
        await kernelPluginPromptFlagsOf(host);
        await openWorkspace(host, 'w1');
        await runOnce(host, 's-after-boot', 'w1');
      },
      { transport, seed: plantPromptPlugin, pluginTrust: async () => true },
    );

    expect(transport.requests.length).toBeGreaterThan(0);
    expect(systemTextOf(transport.requests)).toContain(BODY);
  });

  it('插件那几个排在宿主自己那些之后——同 order 撞上时先来的是仓内的节', async () => {
    await withHost(
      async (host) => {
        await kernelPluginPromptFlagsOf(host);
        await openWorkspace(host, 'w1');
        /*
         * 问的就是 `host.ts` 两处落点调的那一个函数——那是 `promptDirs` 在整个桌面端
         * 唯一的出处，因此这里看到的与 `openWorkspaceContext` 收到的是同一份。
         */
        const directories = workspacePromptDirs(host, 'w1');
        const assembled = directories.map((one) => one.dir);
        const contributed = pluginDirsOf(directories);

        // 防空头支票：这个插件确实贡献了目录，否则下面两条恒真。
        expect(contributed.length).toBeGreaterThan(0);
        expect({ all: contributed.every((dir) => assembled.includes(dir)) }).toEqual({ all: true });

        const firstPlugin = Math.min(...contributed.map((dir) => assembled.indexOf(dir)));
        const ownDirs = assembled.filter((dir) => !contributed.includes(dir));
        const lastOwn = assembled.indexOf(ownDirs[ownDirs.length - 1] ?? '');
        expect(firstPlugin).toBeGreaterThan(lastOwn);
      },
      { seed: plantPromptPlugin, pluginTrust: async () => true },
    );
  });
});

describe('工作区提示词目录：内核插件标志保留权进入真实 caller 链', () => {
  it('catalog 贡献的目录进入工作区实际装配结果', async () => {
    const registry = createPluginContributionRegistry();
    const owner = { id: '@fixture/catalog-prompt', version: '1.0.0', generation: 1 };
    const catalogDir = '/fixture/catalog-prompt';
    registry.register(owner, 'prompt', 'catalog', { dir: catalogDir });

    await withHost(
      async (host) => {
        expect(workspacePromptDirs(host, 'w-catalog').map((one) => one.dir)).toContain(catalogDir);
      },
      {
        pluginCatalog: syntheticPluginCatalog([
          syntheticPluginManifest({ id: owner.id, key: 'catalog-prompt' }),
        ]),
        pluginContributions: registry,
      },
    );
  });

  it('catalog 动态标志撞上内核插件合成标志时省略整个 catalog owner 目录', async () => {
    const registry = createPluginContributionRegistry();
    const owner = { id: '@fixture/catalog-prompt', version: '1.0.0', generation: 1 };
    const catalogDir = '/fixture/catalog-prompt';
    registry.register(owner, 'prompt', 'conflicting', {
      dir: catalogDir,
      flagNames: [PLUGIN_FLAG],
    });

    await withHost(
      async (host) => {
        await kernelPluginPromptFlagsOf(host);
        const directories = workspacePromptDirs(host, 'w-collision');
        const assembled = directories.map((one) => one.dir);

        expect(pluginDirsOf(directories).length).toBeGreaterThan(0);
        expect(assembled).not.toContain(catalogDir);
      },
      {
        seed: plantPromptPlugin,
        pluginTrust: async () => true,
        pluginCatalog: syntheticPluginCatalog([
          syntheticPluginManifest({ id: owner.id, key: 'catalog-prompt' }),
        ]),
        pluginContributions: registry,
      },
    );
  });
});

/**
 * **本次裁决的现场。**
 *
 * 一个在插件装配**之前**就打开的工作区：那个插件的提示词节对它**不生效**，而宿主
 * **说得出这件事**。这条用例证明的是"我们知道自己降级了"，不是"我们假装没降级"——
 * 少了它，同一份代码在"目录根本没接上"与"目录接上了但这一轮赶不上"之间没有任何
 * 可观察的区别。
 */
describe('装配之前就开着的工作区：不生效，且宿主说得出这件事', () => {
  it('正文没到模型手上，而这件事被报了出来，并点了那个包的名', async () => {
    const transport = recordingTransport();
    const notices: string[] = [];
    await withHost(
      async (host) => {
        await provisionModel(host);
        /*
         * **先开工作区，再让运行去触发装配**——这正是桌面端的产线时序：客户端进门
         * 第一件事 `workspace.list` 把每个工作区都开一遍，而那时一个插件都还没装。
         */
        await openWorkspace(host, 'w1');
        await runOnce(host, 's-before-boot', 'w1');
      },
      {
        transport,
        seed: plantPromptPlugin,
        pluginTrust: async () => true,
        onPluginNotice: (line: string) => notices.push(line),
      },
    );

    // 这一轮照样跑得起来：降级不是失败。
    expect(transport.requests.length).toBeGreaterThan(0);
    expect(systemTextOf(transport.requests)).not.toContain(BODY);

    // 而它被说了出来，且指得出是哪个包。
    expect(notices.some((line) => line.includes(`PLUGIN_PROMPT_DEFERRED ${PLUGIN_ID}`))).toBe(true);
  });

  it('那句话是三段式的：发生了什么 / 为什么 / 下一步', async () => {
    const notices: string[] = [];
    await withHost(
      async (host) => {
        await openWorkspace(host, 'w1');
        await kernelPluginPromptFlagsOf(host);
      },
      {
        seed: plantPromptPlugin,
        pluginTrust: async () => true,
        onPluginNotice: (line: string) => notices.push(line),
      },
    );

    const said = promptDeferralMessages(notices).find((message) => message.includes(PLUGIN_ID));
    expect(said).toBeDefined();
    /*
     * **断结构不断文案**（`rules/user-facing-copy.md` 末节）：判据是"这三段各自在不在"，
     * 不是"它们写的是哪几个字"。三段各取一个不可省的锚——
     *
     *  - 发生了什么：点得出那个包（不点名，用户不知道该动哪一个）；
     *  - 为什么：说得出是"打开工作区"这个时刻定死的（不说，用户只会以为它坏了）；
     *  - 下一步：一个他此刻真的执行得了的动作（重新启动）。
     */
    const message = said ?? '';
    expect({
      named: message.includes(PLUGIN_ID),
      why: message.includes('工作区'),
      next: message.includes('重新启动'),
    }).toEqual({ named: true, why: true, next: true });
    // 措辞规矩：内部标识不许当名词单独抛出去，必须挂在「插件」这个词后面。
    expect(message.startsWith('插件')).toBe(true);
  });
});

/**
 * **「一个工作区都没开过」与「开着的那个一个目录都没带」是两回事。**
 *
 * `promptDirectoriesMissedByOpenWorkspace` 把 `undefined` 与 `[]` 刻意分开，就是为了
 * 这一条：合成一个的话，一次还没有人打开过任何工作区的启动会对着一堆刚装好的插件
 * 说"下次打开工作区才生效"——而它们其实一个都没错过，下一次打开就带上了。
 */
describe('一个工作区都没开过时：没有人错过任何东西', () => {
  it('装配跑完也不报"错过了"', async () => {
    let contributed: readonly string[] = [];
    const notices: string[] = [];
    await withHost(
      async (host) => {
        await kernelPluginPromptFlagsOf(host);
        contributed = pluginDirsOf(workspacePromptDirs(host, 'probe-after-boot'));
      },
      {
        seed: plantPromptPlugin,
        pluginTrust: async () => true,
        onPluginNotice: (line: string) => notices.push(line),
      },
    );

    // 防空头支票：插件确实贡献了目录，否则"没人错过"只是因为压根没有东西可错过。
    expect(contributed.length).toBeGreaterThan(0);
    expect(notices.filter((line) => line.includes('PLUGIN_PROMPT_DEFERRED'))).toEqual([]);
  });
});

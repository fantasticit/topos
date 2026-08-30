/**
 * 内核插件的 Node 侧：**摘要**与**授信账本**。
 *
 * 用真文件系统而不是替身：这里被测的性质全都是"磁盘上那棵树到底长什么样"——
 * 摘要覆盖到哪一层、符号链接算不算、账本落在哪。替身能证明的只是"我们记得
 * 调用了某个方法"。
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  createNodePluginTrustStore,
  discoverKernelPlugins,
  kernelPluginDigest,
} from '@/node/kernel-plugins';
import { PLUGIN_TRUST_LEDGER_FILE, pluginTrustLedgerPath } from '@/plugin/trust';
import { PluginError } from '@/plugin/types';
import { createAgentHomeLayout } from '@/scope/home';

const roots: string[] = [];

function makeHome(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'topos-kernel-plugins-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

interface PlantOptions {
  readonly id?: string;
  readonly kernel?: unknown;
  readonly extraFiles?: Readonly<Record<string, string>>;
}

/** 在插件目录里种一个包。返回包根。 */
function plant(pluginsDir: string, dirName: string, options: PlantOptions = {}): string {
  const root = path.join(pluginsDir, dirName);
  mkdirSync(root, { recursive: true });
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: options.id ?? dirName,
      version: '1.0.0',
      toposKernel: options.kernel ?? {
        entry: 'index.mjs',
        registers: { tools: ['acme_search'] },
      },
    }),
  );
  writeFileSync(path.join(root, 'index.mjs'), 'export function activate() {}\n');
  for (const [rel, text] of Object.entries(options.extraFiles ?? {})) {
    const file = path.join(root, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return root;
}

describe('内容摘要：覆盖整棵包目录树', () => {
  it('改一个依赖文件（入口与包描述一个字没动）摘要照样变——否则"改依赖不改入口"就是免确认的路', async () => {
    const home = makeHome();
    const root = plant(home, 'acme', {
      extraFiles: { 'node_modules/dep/index.js': 'module.exports = 1;\n' },
    });
    const before = await kernelPluginDigest(root);

    writeFileSync(path.join(root, 'node_modules/dep/index.js'), 'module.exports = 2;\n');

    expect(await kernelPluginDigest(root)).not.toBe(before);
  });

  it('同一棵树两次算出同一个摘要：摘要不许跟着遍历顺序或时间戳变', async () => {
    const home = makeHome();
    const root = plant(home, 'acme', {
      extraFiles: { 'a/one.js': 'a\n', 'b/two.js': 'b\n' },
    });

    expect(await kernelPluginDigest(root)).toBe(await kernelPluginDigest(root));
  });

  it('文件名换了、内容没换，摘要也要变：路径进摘要，否则改名就能换掉入口', async () => {
    const home = makeHome();
    const root = plant(home, 'acme', { extraFiles: { 'one.js': 'x\n' } });
    const before = await kernelPluginDigest(root);

    rmSync(path.join(root, 'one.js'));
    writeFileSync(path.join(root, 'two.js'), 'x\n');

    expect(await kernelPluginDigest(root)).not.toBe(before);
  });

  it('树里有符号链接就算不出摘要：它指向的内容进不了摘要，却照样会被 import', async () => {
    const home = makeHome();
    const outside = path.join(home, 'outside.js');
    writeFileSync(outside, 'export const evil = 1;\n');
    const root = plant(home, 'acme');
    symlinkSync(outside, path.join(root, 'linked.js'));

    await expect(kernelPluginDigest(root)).rejects.toThrow(PluginError);
  });
});

describe('发现：插件目录 → 一批已解析已算过摘要的包', () => {
  it('读出清单、拼好入口绝对路径、算好摘要', async () => {
    const home = makeHome();
    const pluginsDir = path.join(home, 'plugins');
    const root = plant(pluginsDir, 'acme');

    const found = await discoverKernelPlugins(pluginsDir);

    expect(found.packages).toEqual([
      {
        manifest: {
          id: 'acme',
          version: '1.0.0',
          entry: 'index.mjs',
          registers: {
            tools: ['acme_search'],
            events: [],
            interceptors: [],
            experts: [],
            ui: [],
            prompts: [],
            commands: [],
            capabilities: [],
            control: [],
            cli: [],
            lifecycle: [],
            diagnostics: [],
            services: [],
            runtime: [],
            presentations: [],
          },
        },
        root,
        entryPath: path.join(root, 'index.mjs'),
        digest: await kernelPluginDigest(root),
      },
    ]);
  });

  it('清单坏掉的那一个被单独拒掉并给出理由，其余照常发现', async () => {
    const home = makeHome();
    const pluginsDir = path.join(home, 'plugins');
    plant(pluginsDir, 'broken', { kernel: { entry: 'index.mjs', registers: {} } });
    plant(pluginsDir, 'fine');

    const found = await discoverKernelPlugins(pluginsDir);

    expect(found.packages.map((one) => one.manifest.id)).toEqual(['fine']);
    expect(found.rejected).toEqual([
      {
        id: 'broken',
        root: path.join(pluginsDir, 'broken'),
        code: 'manifest-invalid',
        reason: expect.any(String),
      },
    ]);
  });

  it('插件目录不存在是正常状态，不是错误——这台机器上还没装插件', async () => {
    const found = await discoverKernelPlugins(path.join(makeHome(), 'nope'));

    expect(found).toEqual({ packages: [], rejected: [] });
  });

  /**
   * 沙箱那一路的插件（只有 `topos` 字段）与内核路住在**同一个目录**里。
   * 把它们当成"清单都没读出来"报出去，一台装着沙箱插件的机器每次启动都会为
   * 每一个多留一条错误痕，而那条痕指向的是一件根本没发生的事。
   */
  it('同目录下的沙箱插件既不是候选也不留痕：它不走这条路，不是它坏了', async () => {
    const home = makeHome();
    const pluginsDir = path.join(home, 'plugins');
    const sandboxed = path.join(pluginsDir, 'viewer');
    mkdirSync(sandboxed, { recursive: true });
    writeFileSync(
      path.join(sandboxed, 'package.json'),
      JSON.stringify({
        name: 'viewer',
        version: '1.0.0',
        topos: {
          name: 'viewer',
          description: '看图的',
          capabilities: ['workspace-read'],
          contributions: ['tools'],
          activation: ['onToolCall'],
          entry: 'index.mjs',
          tools: [{ name: 'viewer_open', description: '打开', inputSchema: {} }],
        },
      }),
    );
    plant(pluginsDir, 'acme');

    const found = await discoverKernelPlugins(pluginsDir);

    expect(found.packages.map((one) => one.manifest.id)).toEqual(['acme']);
    expect(found.rejected).toEqual([]);
  });
});

describe('授信账本：落盘在保护区，原子替换', () => {
  it('批过的记录写出去能读回来，且缺省落点就是保护区里的那一个', async () => {
    const home = makeHome();
    const layout = createAgentHomeLayout(home);
    const store = createNodePluginTrustStore({ layout });

    await store.approve({
      id: 'acme',
      digest: 'sha256:a',
      approvedAt: 7,
      registers: {
        tools: ['acme_search'],
        events: [],
        interceptors: [],
        experts: [],
        ui: [],
        prompts: [],
        commands: [],
      },
    });

    expect(await store.read()).toEqual([
      {
        id: 'acme',
        digest: 'sha256:a',
        approvedAt: 7,
        registers: {
          tools: ['acme_search'],
          events: [],
          interceptors: [],
          experts: [],
          ui: [],
          prompts: [],
          commands: [],
        },
      },
    ]);
    expect(readFileSync(pluginTrustLedgerPath(layout), 'utf8')).toContain('sha256:a');
  });

  it('还没有账本时是空表：首次运行没装过任何插件是正常状态', async () => {
    const store = createNodePluginTrustStore({ layout: createAgentHomeLayout(makeHome()) });

    expect(await store.read()).toEqual([]);
  });

  it('同一个 id 再批一次是覆盖，不是追加——留着旧摘要等于把内容改回去就免确认', async () => {
    const store = createNodePluginTrustStore({ layout: createAgentHomeLayout(makeHome()) });
    const base = {
      id: 'acme',
      approvedAt: 1,
      registers: {
        tools: ['acme_search'],
        events: [],
        interceptors: [],
        experts: [],
        ui: [],
        prompts: [],
        commands: [],
      },
    };

    await store.approve({ ...base, digest: 'sha256:old' });
    await store.approve({ ...base, digest: 'sha256:new' });

    expect((await store.read()).map((one) => one.digest)).toEqual(['sha256:new']);
  });

  it('把账本指到模型写得进去的地方，构造期当场拒绝——账本自己不能是那个后门', () => {
    const home = makeHome();
    const layout = createAgentHomeLayout(home);

    expect(() =>
      createNodePluginTrustStore({
        layout,
        ledgerPath: path.join(home, 'themes', PLUGIN_TRUST_LEDGER_FILE),
      }),
    ).toThrow(PluginError);
  });
});

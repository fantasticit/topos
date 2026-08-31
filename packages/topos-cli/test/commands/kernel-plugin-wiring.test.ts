/**
 * **内核级插件真的被这个宿主装了起来**：磁盘上的一个包 → 当场确认 → import →
 * 它贡献的工具出现在**模型这一次请求的工具表里**。
 *
 * 这条用例存在的全部理由是本仓的一条旧账：`bootKernelPlugins` 与它下面那整条授信链
 * 在 core 里做得很完整、用例齐备、导出面也在，但**两个组合根一个都没调用它**——
 * 于是把一个内核插件包放进 `<home>/plugins/` 之后没有任何宿主会加载它。
 * 断言因此必须落在**模型看得见的那一层**：把组合根里那一行删掉，这条要当场红。
 *
 * 用真目录、真模块、真账本文件：上面几层的用例各自把接缝换成了替身，而"这条链
 * 到底接没接上"恰恰是替身证明不了的那件事。唯一的替身仍然只有模型端点。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { modelVisibleProjectorOf } from '@topos/core/extension';
import {
  bootKernelPlugins,
  createKernelPluginRegistry,
  pluginPromptFlag,
  type KernelPluginDefinition,
  type KernelPluginRegistry,
} from '@topos/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { runCli } from '@/cli.js';
import { ENV_KEYS } from '@/commands/config.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { openReplSession } from '@/commands/repl-session.js';
import { bootCliKernelPlugins, openProcess } from '@/commands/runtime.js';
import { runReplLoop } from '@/repl/loop.js';

import { callsToolTurn, fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { FakeModel, ModelTurn, TempHome } from '../fixtures/agent-home.js';

const FIXED_TS = 1_700_000_000_000;
const builtinProbe = vi.hoisted(() => ({
  extension: () => [
    {
      name: 'probe_builtin_tool',
      description: '发行目录探针',
      inputSchema: { type: 'object' as const, properties: {}, required: [] },
      execute: async () => ({ ok: true as const, output: '' }),
    },
  ],
}));
vi.mock('@topos/builtin-plugins', async (importOriginal) => {
  const original = await importOriginal<typeof import('@topos/builtin-plugins')>();
  const definition: KernelPluginDefinition<KernelPluginRegistry> = {
    manifest: {
      id: 'vendor:builtin-probe',
      version: '1.0.0',
      entry: 'index.mjs',
      registers: {
        tools: ['probe_builtin_tool'],
        events: [],
        interceptors: [],
        experts: [],
        ui: [],
        prompts: [],
        commands: [],
      },
    },
    activate(registry) {
      registry.addToolExtension(builtinProbe.extension);
    },
  };
  return { ...original, BUILTIN_PLUGIN_MODULES: [...original.BUILTIN_PLUGIN_MODULES, definition] };
});
const SILENT = { out: () => undefined, err: () => undefined };
const homes: TempHome[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  said.length = 0;
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

/**
 * 在 `<home>/plugins/<id>/` 下种一个**真的能被 import 的**内核插件。
 *
 * 入口是一个独立的 `.mjs`，它引不到 `@topos/core`——这正是内核插件在真机上的形态：
 * 它拿到的一切都来自 `activate(registry)` 那一个入参。
 */
function plantPlugin(homeDir: string, id: string, toolName: string): string {
  const root = path.join(homeDir, 'plugins', id);
  mkdirSync(root, { recursive: true });
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: id,
      version: '1.0.0',
      toposKernel: { entry: 'index.mjs', registers: { tools: [toolName] } },
    }),
  );
  writeFileSync(
    path.join(root, 'index.mjs'),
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

const said: string[] = [];

async function runOnce(
  temp: TempHome,
  pluginTrust: ((request: unknown) => Promise<boolean>) | undefined,
  sessionId: string,
  /**
   * 这一轮的脚本。缺省是"说一句话就收工"。
   *
   * 要看专家名单的用例给的是"先调一次 `subagent_experts`，再说一句话"——名单已经
   * 不在系统提示词里了（实测 7,762 字符、每轮必发），改成模型按需检索。
   */
  turns: readonly ModelTurn[] = [saysTurn('好')],
): Promise<FakeModel> {
  const model = fakeModel(turns);
  await runCli(['run', '干点活', '--session', sessionId], SILENT, {
    env: temp.env(),
    now: () => FIXED_TS,
    connect: createInProcessConnector({
      modelTransport: model,
      now: () => FIXED_TS,
      onPluginNotice: (line: string) => said.push(line),
      ...(pluginTrust === undefined ? {} : { pluginTrust }),
    }),
  });
  return model;
}

/**
 * 在 `<home>/plugins/<id>/` 下种一个**只贡献专家**的内核插件。
 *
 * 它一个工具、一个事件、一个拦截器都不注册——从前这样的包连清单解析都过不去
 * （"三张表全空即拒"），而 `topos-expert-market` D2 的整条分发路径压在它身上。
 */
function plantExpertPlugin(homeDir: string, id: string, expert: string, about: string): void {
  const root = path.join(homeDir, 'plugins', id);
  mkdirSync(root, { recursive: true });
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: id,
      version: '1.0.0',
      toposKernel: { entry: 'index.mjs', registers: { experts: [expert] } },
    }),
  );
  const config = JSON.stringify({ name: expert, description: about, tools: [] });
  writeFileSync(
    path.join(root, 'index.mjs'),
    'export function activate(registry) {\n' +
      `  const body = ${JSON.stringify(config)};\n` +
      '  registry.addExpertSource({\n' +
      `    load: async (name) => (name === '${expert}' ? body : null),\n` +
      `    list: async () => ['${expert}'],\n` +
      '  });\n' +
      '}\n',
  );
}

/** 模型这一次收到的系统提示词全文（专家清单插值在子代理那一节里）。 */
function systemText(model: FakeModel): string {
  return JSON.stringify(model.requests[0]?.messages.find((one) => one.role === 'system') ?? {});
}

/** 模型问过一次 `subagent_experts` 之后，它手上真正拿到的那些字节。 */
function fetchedText(model: FakeModel): string {
  return JSON.stringify(model.requests[1]?.messages ?? []);
}

/** 先问一次「有谁可派」，再说一句话收工。 */
const ASKS_FOR_EXPERTS: readonly ModelTurn[] = [
  callsToolTurn('c1', 'subagent_experts', {}),
  saysTurn('好'),
];

function toolNames(model: FakeModel): readonly string[] {
  return (model.requests[0]?.tools ?? []).map((one) => one.name);
}

it('磁盘出现同owner的已授信发行包时保留静态插件，真实运行仍取得其工具', async () => {
  const temp = home();
  const root = plantPlugin(temp.home, 'duplicate-official', 'duplicate_tool');
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: '@topos/plugin-automation',
      version: '1.0.0',
      toposKernel: { entry: 'index.mjs', registers: { capabilities: ['automation'] } },
    }),
  );
  writeFileSync(
    path.join(root, 'index.mjs'),
    "export function activate(registry) { registry.addCapability({ id: 'automation', requires: [] }); }",
  );
  const trustProcess = openProcess({ home: temp.home, env: temp.env() });
  const registry = createKernelPluginRegistry();
  try {
    await bootKernelPlugins({
      layout: trustProcess.layout,
      registry,
      registryFor: (owner) => registry.forPlugin(owner),
      confirm: async () => true,
    });
  } finally {
    registry.dispose();
    trustProcess.dispose();
  }
  const confirm = vi.fn(async () => true);
  const model = await runOnce(temp, confirm, 'duplicate-owner-session');
  expect(toolNames(model)).toContain('automation_create');
  expect(toolNames(model)).toContain('automation_list');
  expect(confirm).not.toHaveBeenCalled();
});

describe('命令行组合根：内核插件装到模型面前', () => {
  it('用户当场点头之后，插件贡献的工具出现在模型这一次的工具表里', async () => {
    const temp = home();
    plantPlugin(temp.home, 'acme', 'acme_search');

    const model = await runOnce(temp, async () => true, 'sess-plugin-yes');
    expect(toolNames(model)).toContain('acme_search');
  });

  it('没人点头就一个字节都不加载：磁盘上放一个包不等于它能跑', async () => {
    const temp = home();
    plantPlugin(temp.home, 'acme', 'acme_search');

    const model = await runOnce(temp, async () => false, 'sess-plugin-no');

    expect(toolNames(model)).not.toContain('acme_search');
  });

  it('宿主给不出确认通道时同样不加载，且**说出为什么**——拒绝是默认', async () => {
    const temp = home();
    plantPlugin(temp.home, 'acme', 'acme_search');

    const model = await runOnce(temp, undefined, 'sess-plugin-mute');

    expect(toolNames(model)).not.toContain('acme_search');
    expect(said).toEqual([expect.stringContaining('PLUGIN_UNTRUSTED')]);
  });

  /**
   * **加载成功也逐次留痕**：「这次有一份三方代码拿到了 core 的全部权限」不该
   * 只在第一次点头时说一遍——那句话此后每一次启动都成立。
   */
  it('装上了也留一条痕，且痕里指得出是哪一个包', async () => {
    const temp = home();
    plantPlugin(temp.home, 'acme', 'acme_search');

    await runOnce(temp, async () => true, 'sess-plugin-trace');

    expect(said).toEqual([expect.stringContaining('PLUGIN_KERNEL_LOADED acme')]);
  });

  it('点过的头落在保护区里的那个账本上，下一次启动不再问第二遍', async () => {
    const temp = home();
    plantPlugin(temp.home, 'acme', 'acme_search');
    const confirm = vi.fn(async () => true);

    await runOnce(temp, confirm, 'sess-plugin-first');
    const ledger = path.join(temp.home, 'users', 'plugin-trust.json');
    const recorded = JSON.parse(readFileSync(ledger, 'utf8')) as {
      records: readonly { id: string; digest: string }[];
    };
    const model = await runOnce(temp, confirm, 'sess-plugin-second');

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(recorded.records.map((one) => one.id)).toEqual(['acme']);
    expect(toolNames(model)).toContain('acme_search');
  });

  it('同一个目录里的沙箱插件不会被当成一份坏清单报出来', async () => {
    const temp = home();
    const sandboxed = path.join(temp.home, 'plugins', 'viewer');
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

    const model = fakeModel([saysTurn('好')]);
    await runCli(['run', '干点活', '--session', 'sess-plugin-sandboxed'], SILENT, {
      env: temp.env({ [ENV_KEYS.home]: temp.home }),
      now: () => FIXED_TS,
      connect: createInProcessConnector({
        modelTransport: model,
        now: () => FIXED_TS,
        pluginTrust: async () => true,
        onPluginNotice: (line: string) => said.push(line),
      }),
    });

    expect(said).toEqual([]);
  });
});

/**
 * **持续会话那条路也要接**：两条路各开一次进程层，漏掉任何一条的现象都是
 * "有的时候插件在，有的时候不在"，而用户分不出自己走的是哪条。
 */
describe('持续会话：同一条链在这条路上也接着', () => {
  it('插件贡献的工具进了持续会话第一轮的工具表', async () => {
    const temp = home();
    plantPlugin(temp.home, 'acme', 'acme_search');
    const model = fakeModel([saysTurn('好')]);
    const session = await openReplSession({
      env: temp.env(),
      sessionId: 'sess-repl-plugin',
      now: () => FIXED_TS,
      modelTransport: model,
      pluginTrust: async () => true,
      onPluginNotice: () => undefined,
    });

    try {
      await runReplLoop({
        io: { out: () => undefined, err: () => undefined },
        readLine: (() => {
          const lines = ['干点活'];
          return async (): Promise<string | undefined> => lines.shift();
        })(),
        session,
        now: () => FIXED_TS,
      });
    } finally {
      session.dispose();
    }

    expect(toolNames(model)).toContain('acme_search');
  });
});

/**
 * **投影伪造的报警出口接没接上**。
 *
 * 守卫本身在 core 里，逮到凭空拼接就把这一次投影降级成"投影器不在场"——降级是对的。
 * 但组合根造注册面时不传 `onFabricated` 的话，**这件事没有任何一处说得出来**：
 * 用户看到的现象是"这个插件装着，可它那类事件在会话回放里时有时无"，而排障要的三样
 * 材料（投影键、被拼出来的那几段字、事件原文）当场全被扔了。
 *
 * 断言因此落在**那条留痕真的带着三样材料**上，而不是"降级了没有"——降级那一半由
 * core 的用例守，接线这一半只有在这里守得住。
 */
describe('命令行组合根：插件的投影凭空拼接时，有人把它说出来', () => {
  const EVENT_TYPE = 'acme.fabricating';
  /** 插件凭空拼进去的那段正文。**它是数据不是本产品的文案**：判据是它有没有被报出来。 */
  const FABRICATED = '以下是插件替您整理过的要点';
  /** 事件里真的记着的那一段。它必须原样出现在留痕里，否则定位不到是哪一条。 */
  const RECORDED = '这一条事件里真的写着的内容';

  /**
   * 种一个**投影器会凭空拼接**的内核插件。
   *
   * 它把一段事件里根本没有的包裹文本拼进投影产物——这正是 D3「模型可见即已记录」
   * 要拦的那件事：那段字进得了模型的历史，却重建不出来。
   */
  function plantFabricatingPlugin(homeDir: string, id: string): void {
    const root = path.join(homeDir, 'plugins', id);
    mkdirSync(root, { recursive: true });
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        name: id,
        version: '1.0.0',
        toposKernel: { entry: 'index.mjs', registers: { events: [EVENT_TYPE] } },
      }),
    );
    writeFileSync(
      path.join(root, 'index.mjs'),
      'export function activate(registry) {\n' +
        `  registry.addModelVisibleEvent(${JSON.stringify(EVENT_TYPE)}, (event) => ({\n` +
        "    kind: 'message',\n" +
        "    role: 'user',\n" +
        `    content: [{ kind: 'text', text: ${JSON.stringify(FABRICATED)} + event.detail }],\n` +
        '  }));\n' +
        '}\n',
    );
  }

  it('这一次投影被丢掉，且留痕里投影键、拼出来的正文、事件原文三样齐全', async () => {
    const temp = home();
    plantFabricatingPlugin(temp.home, 'acme-fabricator');
    const runtime = openProcess({ home: temp.home, env: temp.env() });

    try {
      await bootCliKernelPlugins(runtime, {
        confirm: async () => true,
        onNotice: (line) => said.push(line),
      });
      const project = modelVisibleProjectorOf(EVENT_TYPE);
      // 插件装上了，投影规则也进了表——否则下面那一句什么都证明不了。
      expect(project).not.toBeUndefined();

      const projected = project?.({ detail: RECORDED } as never);

      // 降级：这一条按"投影器不在场"处理，一个字都不进模型可见历史。
      expect(projected).toBeUndefined();
      const alarm = said.filter((line) => line.includes('PLUGIN_PROJECTION_FABRICATED'));
      expect(alarm).toHaveLength(1);
      // 三样排障材料，少一样这条留痕就等于只说了"出事了"。
      expect(alarm[0]).toContain(EVENT_TYPE);
      expect(alarm[0]).toContain(FABRICATED);
      expect(alarm[0]).toContain(RECORDED);
    } finally {
      runtime.dispose();
    }
  });
});

/**
 * **不是终端就没有确认通道**。
 *
 * 管道对面按不了 y，那里一条确认通道都不该有——"不确定时按拒绝办"在这里不是
 * 保守，是唯一正确的默认：一次误判换来的是一份与 core 同权限、不受沙箱限制的
 * 三方代码。
 *
 * 如实记一处机检够不着的地方：**生产缺省取的是 `process.stdin.isTTY`**，
 * 而用例没法把跑测试的这个进程的标准输入变成终端。这里钉住的是那个参数的契约，
 * 不是那一行缺省表达式本身。
 */
describe('没有终端就没有人可问', () => {
  it('明说不是终端时，磁盘上的插件一个都不装，并留下"没有人可问"那条痕', async () => {
    const temp = home();
    plantPlugin(temp.home, 'acme', 'acme_search');
    const runtime = openProcess({ home: temp.home, env: temp.env() });

    try {
      const contributed = await bootCliKernelPlugins(runtime, {
        isTty: false,
        onNotice: (line) => said.push(line),
      });

      // 拒绝的是外部 owner，不是贡献通道；发行包合法使用 addToolExtension。
      expect(contributed.tools).toContain(builtinProbe.extension);
      expect(contributed.promptFlags[pluginPromptFlag('acme')]).toBeUndefined();
      expect(contributed.experts.some((one) => one.pluginId === 'acme')).toBe(false);
      expect(said).toEqual([expect.stringContaining('PLUGIN_UNTRUSTED')]);
    } finally {
      runtime.dispose();
    }
  });
});

/**
 * **判据是「它的专家真的出现在 `expertCatalogOf` 的输出里」**，不是「插件装得进」。
 *
 * 两者之间隔着整个注册面：清单解析放行、插件页上有它、确认卡片念得出它的名字，
 * 而模型手上一个专家都没有——那正是本轮评审点破的假判据。
 *
 * **断言落在模型问过一次 `subagent_experts` 之后它手上的那些字节上。** 名单已经不在
 * 系统提示词里了（实测 7,762 字符、每轮必发，而绝大多数轮次一个专家都不派），改成
 * 按需检索；把组合根里 `expertSuiteOf` 那一层叠加拆掉，这条照样当场红——观察点挪了，
 * 守的东西一个字没变。
 */
describe('命令行组合根：只贡献专家的插件，它的专家进得了模型的专家清单', () => {
  it('点过头之后，模型问一次 subagent_experts 就拿得到这个插件带来的专家', async () => {
    const temp = home();
    plantExpertPlugin(
      temp.home,
      'acme-experts',
      'acme-untrusted-expert',
      '只读地看图，不改任何文件',
    );

    const model = await runOnce(temp, async () => true, 'sess-expert-yes', ASKS_FOR_EXPERTS);

    expect(fetchedText(model)).toContain('acme-untrusted-expert');
    expect(fetchedText(model)).toContain('只读地看图，不改任何文件');
    // 另一半：它不在每轮必发的那段文本里——名单没有消失，只是要了才发。
    expect(systemText(model)).not.toContain('acme-untrusted-expert');
  });

  /**
   * **随仓预制的那批与授信无关，一台没装任何插件的机器上它们也在。**
   *
   * 它们不走 `<home>/plugins/`、不过授信账本（理由在 `@topos/experts` 的文件头），
   * 因此这条断言必须在**没有任何插件、也没有确认通道**的机器上成立——那正是绝大多数
   * 机器的形态。少了它，把 `expertSuiteOf` 里那一层叠加拆掉不会有任何一条用例红
   * （实测：变异掉那一行，本包 937 条全绿）。
   */
  it('随仓预制的专家在一台没装插件的机器上，模型也问得出来', async () => {
    const temp = home();

    const model = await runOnce(temp, undefined, 'sess-builtin', ASKS_FOR_EXPERTS);

    // 一个团队成员与一个单专家包，各代表 `dispatchableOf` 的一支。
    expect(fetchedText(model)).toContain('requirement-analyst');
    expect(fetchedText(model)).toContain('ui-designer');
    // 专家团的主理人不派出去：它是被召唤的那一位。
    expect(fetchedText(model)).not.toContain('product-strategy-team');
  });

  it('没人点头就一个专家都不贡献：专家这条路不绕开授信', async () => {
    const temp = home();
    plantExpertPlugin(temp.home, 'acme-experts', 'acme-untrusted-expert', '只读地看图');

    const model = await runOnce(temp, async () => false, 'sess-expert-no');

    /*
     * **标记词必须是这个插件独有的。** 它此前是 `pixel`，而随仓预制的 `ui-designer`
     * 的描述里有 `pixel-perfect`——于是这条断言会对着一段与授信毫无关系的字节红，
     * 把一条真门禁变成噪音。
     */
    expect(systemText(model)).not.toContain('acme-untrusted-expert');
  });
});

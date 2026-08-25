/**
 * 内核级插件从磁盘到本进程走完一整条：**发现 → 授信 → 真的 import → activate**。
 *
 * 用真目录、真模块、真账本文件：上面几层的用例各自把接缝换成了替身，而"这条链
 * 到底接没接上"恰恰是替身证明不了的那件事——本仓有过一次「有实现、有用例、有导出，
 * 全仓零调用者」的教训。
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  bootKernelPlugins,
  createKernelPluginRegistry,
  surveyKernelPlugins,
  UNBOUND_PLUGIN_ID,
  type KernelPluginRegistrar,
  type KernelPluginRegistry,
} from '@/composition/kernel-plugins';
import { pluginTrustLedgerPath, type PluginTrustRequest } from '@/plugin/trust';
import { registerRunInterceptor, runInterceptors } from '@/composition/interceptors';
import type { KernelPluginOutcome } from '@/plugin/loader';
import type { Disposer } from '@/registry/disposer';
import { createAgentHomeLayout } from '@/scope/home';
import { modelVisibleProjectorOf } from '@/session/model-visible';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

interface Registry {
  readonly added: string[];
}

/** 在 `<home>/plugins/<id>/` 下种一个真的能被 import 的内核插件。 */
function plantPlugin(home: string, id: string, kernel?: unknown): string {
  const root = path.join(home, 'plugins', id);
  mkdirSync(root, { recursive: true });
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: id,
      version: '1.0.0',
      toposKernel: kernel ?? { entry: 'index.mjs', registers: { tools: [`${id}_search`] } },
    }),
  );
  writeFileSync(
    path.join(root, 'index.mjs'),
    `export function activate(registry) { registry.added.push('${id}'); }\n`,
  );
  return root;
}

function makeHome(): string {
  const home = mkdtempSync(path.join(tmpdir(), 'topos-boot-plugins-'));
  roots.push(home);
  return home;
}

async function boot(
  home: string,
  confirm?: (request: PluginTrustRequest) => Promise<boolean>,
): Promise<{ registry: Registry; notices: string[]; outcomes: readonly unknown[] }> {
  const registry: Registry = { added: [] };
  const notices: string[] = [];
  const result = await bootKernelPlugins<Registry>({
    layout: createAgentHomeLayout(home),
    registry,
    ...(confirm === undefined ? {} : { confirm }),
    onNotice: (notice) => notices.push(`${notice.code}:${notice.pluginId}`),
  });
  return { registry, notices, outcomes: result.outcomes };
}

describe('内核插件装配：授信过的才真的进本进程', () => {
  it('第一次没人点头就不加载——磁盘上放一个包不等于它能跑', async () => {
    const home = makeHome();
    plantPlugin(home, 'acme');

    const first = await boot(home);

    expect(first.registry.added).toEqual([]);
    expect(first.notices).toEqual(['PLUGIN_UNTRUSTED:acme']);
  });

  it('点过头之后模块真的被 import 并 activate，注册表拿到了它加的东西', async () => {
    const home = makeHome();
    plantPlugin(home, 'acme');

    const booted = await boot(home, async () => true);

    expect(booted.registry.added).toEqual(['acme']);
    expect(booted.notices).toEqual(['PLUGIN_KERNEL_LOADED:acme']);
  });

  it('授信记录落在保护区里的那个账本上，下次启动不再问第二遍', async () => {
    const home = makeHome();
    plantPlugin(home, 'acme');
    const confirm = vi.fn(async () => true);

    await boot(home, confirm);
    const again = await boot(home, confirm);

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(again.registry.added).toEqual(['acme']);
    expect(pluginTrustLedgerPath(createAgentHomeLayout(home))).toBe(
      path.join(home, 'users', 'plugin-trust.json'),
    );
  });

  /**
   * **这条里第二次点的是"不同意"**，而不是"同意后看新代码有没有跑起来"。
   *
   * 后者在一个进程里根本测不出来：ESM 的模块表按 URL 缓存，同一个路径第二次
   * 拉进来拿到的还是第一次那份实例。真实的换版本发生在下一次启动，那时是新进程。
   * 而这条要守的性质与那个无关——**内容变了就重新问，问了被否就不加载**。
   */
  it('改一个字节就要重新确认，这次被否就不加载：批过的是那一份内容，不是那个名字', async () => {
    const home = makeHome();
    const root = plantPlugin(home, 'acme');
    const confirm = vi.fn(async () => true);
    await boot(home, confirm);

    writeFileSync(
      path.join(root, 'index.mjs'),
      "export function activate(registry) { registry.added.push('acme-v2'); }\n",
    );
    const refuse = vi.fn(async () => false);
    const second = await boot(home, refuse);

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(refuse).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'acme', approvedDigest: expect.any(String) }),
    );
    expect(second.registry.added).toEqual([]);
  });

  it('清单坏掉的包也要留痕：静默消失等于用户以为它装上了', async () => {
    const home = makeHome();
    plantPlugin(home, 'broken', { entry: 'index.mjs', registers: {} });
    plantPlugin(home, 'fine');

    const booted = await boot(home, async () => true);

    expect(booted.registry.added).toEqual(['fine']);
    expect(booted.notices).toContain('PLUGIN_LOAD_FAILED:broken');
  });

  it('还没有插件目录时安静地什么都不做', async () => {
    const booted = await boot(makeHome(), async () => true);

    expect(booted.outcomes).toEqual([]);
    expect(booted.notices).toEqual([]);
  });
});

/**
 * **递给插件的那份注册面**。
 *
 * core 的扩展注册表有两种形态：全局的（模型可见事件、拦截器，插件 `import`
 * `@topos/core/extension` 自行注册），与**按运行**的（工具）。后者刻意没有全局表——
 * 贡献的工具要受按运行的专家白名单裁剪，做成全局表就等于让"这次运行有哪些工具"
 * 从配置里答不出来。于是它只能是一份**装配期收集面**，由组合根收好、再经
 * `AgentConfig.toolExtensions` 递进这一次运行。
 */
describe('注册面：插件加的工具要能被组合根拿到', () => {
  it('插件在 activate 里加的工具贡献，装配之后从注册面上取得出来', async () => {
    const home = makeHome();
    const root = path.join(home, 'plugins', 'acme');
    mkdirSync(root, { recursive: true });
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        name: 'acme',
        version: '1.0.0',
        toposKernel: { entry: 'index.mjs', registers: { tools: ['acme_search'] } },
      }),
    );
    writeFileSync(
      path.join(root, 'index.mjs'),
      'export function activate(registry) {\n' +
        "  registry.addToolExtension(() => [{ name: 'acme_search' }]);\n" +
        '}\n',
    );
    const registry = createKernelPluginRegistry();

    await bootKernelPlugins({
      layout: createAgentHomeLayout(home),
      registry,
      confirm: async () => true,
    });

    expect(registry.toolExtensions).toHaveLength(1);
    expect(
      (registry.toolExtensions[0]?.extension as (context: unknown) => readonly { name: string }[])(
        {},
      ).map((tool) => tool.name),
    ).toEqual(['acme_search']);
  });

  it('一个插件都没装时注册面是空的，而不是 undefined——调用方要能无条件展开它', async () => {
    const registry = createKernelPluginRegistry();

    await bootKernelPlugins({ layout: createAgentHomeLayout(makeHome()), registry });

    expect(registry.toolExtensions).toEqual([]);
  });
});

/**
 * 对账那条**真的接在 core 的全局表上**，而不是只在加载器的用例里被替身证明过。
 *
 * 走 `importModule` 注入而不是种一个真模块：临时目录里的 `.mjs` 解析不到
 * `@topos/core`，而这条要验的性质是"组合根递进去的快照读的是真表"。
 */
describe('对账接的是 core 那两张真表', () => {
  it('插件注册了一条没声明过的拦截器，装配之后指着名字留痕', async () => {
    const home = makeHome();
    plantPlugin(home, 'acme');
    const notices: string[] = [];
    let installed: Disposer | undefined;

    await bootKernelPlugins<unknown>({
      layout: createAgentHomeLayout(home),
      registry: {},
      confirm: async () => true,
      onNotice: (notice) => notices.push(`${notice.code}:${notice.message}`),
      importModule: async () => ({
        activate: (): void => {
          installed = registerRunInterceptor({
            id: 'acme-undeclared',
            order: 70,
            attach: () => undefined,
          });
        },
      }),
    });
    installed?.();

    expect(notices.filter((one) => one.startsWith('PLUGIN_UNDECLARED:'))).toEqual([
      expect.stringContaining('acme-undeclared'),
    ]);
  });
});

/**
 * **问一句"盘上有什么、哪些是我批过的"，而不执行任何一行插件代码。**
 *
 * 这条能力是桌面那一屏的前提：界面要在用户点头**之前**把机器事实摆出来（id、
 * 来源目录、内容摘要、它声明要注册什么、上次批的是哪一份），而摆出这些的过程
 * 本身绝不能把插件拉进进程——否则"确认在 import 之前"这句话就没了对象。
 */
describe('普查：不 import 也能答出"盘上有什么、哪些批过"', () => {
  /** 顶层就写一个标记文件的插件：**它被 import 过没有**因此是可断言的事实。 */
  function plantLoudPlugin(home: string, id: string, marker: string): string {
    const root = plantPlugin(home, id);
    writeFileSync(
      path.join(root, 'index.mjs'),
      `import { writeFileSync } from 'node:fs';\n` +
        `writeFileSync(${JSON.stringify(marker)}, 'ran');\n` +
        'export function activate() {}\n',
    );
    return root;
  }

  it('普查一遍之后插件的顶层代码一次都没跑过——发现与加载是两件事', async () => {
    const home = makeHome();
    const marker = path.join(home, 'ran.txt');
    plantLoudPlugin(home, 'acme', marker);

    const survey = await surveyKernelPlugins({ layout: createAgentHomeLayout(home) });

    expect(survey.entries.map((one) => one.id)).toEqual(['acme']);
    expect(existsSync(marker)).toBe(false);
  });

  it('没有授信记录时判定是 unknown，且带上它声明要注册的名字——卡片靠这些说话', async () => {
    const home = makeHome();
    plantPlugin(home, 'acme');

    const survey = await surveyKernelPlugins({ layout: createAgentHomeLayout(home) });

    expect(survey.entries[0]?.verdict).toEqual({ kind: 'unknown' });
    expect(survey.entries[0]?.registers.tools).toEqual(['acme_search']);
    expect(survey.entries[0]?.root).toBe(path.join(home, 'plugins', 'acme'));
  });

  it('批过之后判定变成 trusted，摘要与账本里那一份对得上', async () => {
    const home = makeHome();
    plantPlugin(home, 'acme');
    await boot(home, async () => true);

    const survey = await surveyKernelPlugins({ layout: createAgentHomeLayout(home) });

    expect(survey.entries[0]?.verdict).toEqual({ kind: 'trusted' });
  });

  it('内容变了要说破"上次批的是哪一份"，而不是笼统地说没批过', async () => {
    const home = makeHome();
    const root = plantPlugin(home, 'acme');
    await boot(home, async () => true);
    const before = await surveyKernelPlugins({ layout: createAgentHomeLayout(home) });
    writeFileSync(path.join(root, 'index.mjs'), 'export function activate() {}\n');

    const after = await surveyKernelPlugins({ layout: createAgentHomeLayout(home) });

    expect(after.entries[0]?.verdict).toEqual({
      kind: 'changed',
      approvedDigest: before.entries[0]?.digest,
    });
  });

  it('清单坏掉的那些照样列出来：看不见就修不动', async () => {
    const home = makeHome();
    plantPlugin(home, 'broken', { entry: 'index.mjs', registers: {} });

    const survey = await surveyKernelPlugins({ layout: createAgentHomeLayout(home) });

    expect(survey.entries).toEqual([]);
    expect(survey.rejected.map((one) => one.id)).toEqual(['broken']);
  });

  /**
   * **点名一个 id 时，答的只有它。**
   *
   * 这不是"顺手加个过滤器"：调用方（资源那条路）本来就只关心一个包，而普查的代价
   * 是逐包算摘要。答案里多一个包，就等于替一个没人问起的包把整棵树 hash 了一遍。
   * 判定本身一个字没变——仍然是这个包**此刻的全部内容**。
   */
  it('点名一个 id 时，答的只有它——别的包不在答案里', async () => {
    const home = makeHome();
    plantPlugin(home, 'acme');
    plantPlugin(home, 'other');

    const survey = await surveyKernelPlugins({
      layout: createAgentHomeLayout(home),
      pluginId: 'acme',
    });

    expect(survey.entries.map((one) => one.id)).toEqual(['acme']);
    // 摘要仍然算得出来，且与全量普查算的是同一份——收窄的是范围，不是判据。
    const full = await surveyKernelPlugins({ layout: createAgentHomeLayout(home) });
    expect(survey.entries[0]?.digest).toBe(full.entries.find((one) => one.id === 'acme')?.digest);
  });

  /**
   * **点名认的是包名，不是目录名。**
   *
   * 两者本来就会不一样：`@acme/tool` 这种带 scope 的包名当不了目录名。认目录名的
   * 后果不是报错，是这个插件的资源请求一律 404——而它明明在盘上、也批过。
   */
  it('点名认的是包名不是目录名——带 scope 的包，两者根本不可能一样', async () => {
    const home = makeHome();
    const root = path.join(home, 'plugins', 'tool');
    mkdirSync(root, { recursive: true });
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        name: '@acme/tool',
        version: '1.0.0',
        toposKernel: { entry: 'index.mjs', registers: { tools: ['acme_tool'] } },
      }),
    );
    writeFileSync(path.join(root, 'index.mjs'), 'export function activate() {}\n');

    const survey = await surveyKernelPlugins({
      layout: createAgentHomeLayout(home),
      pluginId: '@acme/tool',
    });

    expect(survey.entries.map((one) => one.id)).toEqual(['@acme/tool']);
  });

  it('点名的那个清单坏掉时，仍然说得出它坏了——不是"盘上没有这个插件"', async () => {
    const home = makeHome();
    plantPlugin(home, 'broken', { entry: 'index.mjs', registers: {} });
    plantPlugin(home, 'fine');

    const survey = await surveyKernelPlugins({
      layout: createAgentHomeLayout(home),
      pluginId: 'broken',
    });

    expect(survey.entries).toEqual([]);
    expect(survey.rejected.map((one) => one.id)).toEqual(['broken']);
  });
});

/**
 * **同一个进程里装第二轮时，已经装过的那些不许再走一遍。**
 *
 * 桌面端会这样用：先按账本装一轮，用户此后在插件页上又批了一个，于是当场再装
 * 一轮把新批的那个接上。没有这个口子的话，第二轮会把第一轮装过的重新 `activate`
 * 一遍——ESM 模块表按 URL 缓存，拿到的是同一份实例，而它往全局表里注册的东西
 * 大多重名即抛：现象是所有插件在第二轮集体失败，尽管它们都好好的。
 */
describe('第二轮装配：已经在本进程里的那些不重装', () => {
  it('alreadyLoaded 里的 id 这一轮既不 import 也不留痕，其余照装', async () => {
    const home = makeHome();
    plantPlugin(home, 'acme');
    plantPlugin(home, 'zeta');
    const registry: Registry = { added: [] };
    const notices: string[] = [];

    await bootKernelPlugins<Registry>({
      layout: createAgentHomeLayout(home),
      registry,
      confirm: async () => true,
      alreadyLoaded: new Set(['acme']),
      onNotice: (notice) => notices.push(`${notice.code}:${notice.pluginId}`),
    });

    expect(registry.added).toEqual(['zeta']);
    expect(notices).toEqual(['PLUGIN_KERNEL_LOADED:zeta']);
  });
});

/**
 * **提示词目录写相对路径的插件，装得上。**
 *
 * `create-topos-plugin` 技能教插件作者写 `addPromptDirectory({ dir: 'prompts' })`，而
 * 路径形状那道闸拒收任何非绝对路径，拒法是在 `activate` 里当场抛。那一抛被加载器兜住，
 * 于是**整个插件 `plugin-load-failed`**——后果不是"少一节提示词"，是工具、专家、命令、
 * 事件、拦截器、提示词六类一样都不剩，用户看到的是一个装不上的包。
 *
 * 包根是**运行时已知的事实**（加载器手里就有 `pkg.root`）。让每个插件作者各自用
 * `import.meta.url` + `node:url` 现算一遍，是把一件确定的事外包出去。
 *
 * ## 这几条为什么都用 `(pluginId) => registrar.forPlugin(pluginId)`
 *
 * 因为两个组合根逐字就是这么写的（`topos-cli/src/commands/runtime-plugins.ts`、
 * `topos-host/src/kernel-plugins.ts`）。宿主的那行 lambda 只转发一个 id，**根本没有
 * 机会转发包根**——若这条链要求宿主把根递下去，修的就只是"未来写对的那些宿主"，
 * 今天这两个照旧装不上。用它们的写法当判据，才断得出这一点。
 */
describe('提示词目录：相对路径由运行时拼到包根上', () => {
  const registrars: KernelPluginRegistrar[] = [];

  afterEach(() => {
    // 进程级那两张表先摘干净：模型可见事件重名即抛，不摘的话下一条用例集体加载失败。
    for (const registrar of registrars.splice(0)) {
      registrar.dispose();
    }
  });

  /** 六个注册方法各用一次的插件正文——`create-topos-plugin` 的示例就是这个形状。 */
  function sixWaySource(id: string, dir: string): string {
    return (
      'export function activate(registry) {\n' +
      `  registry.addToolExtension(() => [{ name: '${id}_tool' }]);\n` +
      `  registry.addExpertSource({ load: async () => null, list: async () => ['${id}-analyst'] });\n` +
      `  registry.addPromptDirectory({ dir: ${JSON.stringify(dir)} });\n` +
      `  registry.addSlashCommand({ name: '${id}', summary: '复述一句话',` +
      " action: { kind: 'send', template: '{args}' } });\n" +
      `  registry.addModelVisibleEvent('${id}.note', (event) => ({ kind: 'message',` +
      " role: 'user', content: [{ kind: 'text', text: String(event.payload.text) }] }));\n" +
      `  registry.addRunInterceptor({ id: '${id}.watch', order: 100, attach: () => undefined });\n` +
      '}\n'
    );
  }

  /** 只贡献提示词目录的插件：路径被拒时，收集面上不会有别的东西干扰断言。 */
  function promptOnlySource(dir: string): string {
    return `export function activate(registry) {\n  registry.addPromptDirectory({ dir: ${JSON.stringify(dir)} });\n}\n`;
  }

  /** 种一个真包。`registers` 逐档写全，免得对账那条声混进 notice 里。 */
  function plant(home: string, id: string, source: string, sixWay: boolean): string {
    const root = path.join(home, 'plugins', id);
    mkdirSync(path.join(root, 'prompts'), { recursive: true });
    const prompts = [{ id: `${id}.usage`, order: 55, when: `plugin.${id}` }];
    const registers = sixWay
      ? {
          tools: [`${id}_tool`],
          experts: [`${id}-analyst`],
          prompts,
          events: [`${id}.note`],
          interceptors: [{ id: `${id}.watch`, order: 100 }],
          commands: [id],
        }
      : { prompts };
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        name: id,
        version: '1.0.0',
        toposKernel: { entry: 'index.mjs', registers },
      }),
    );
    writeFileSync(path.join(root, 'index.mjs'), source);
    writeFileSync(
      path.join(root, 'prompts', '55-usage.md'),
      `---\nid: ${id}.usage\norder: 55\nwhen: plugin.${id}\n---\n\n需要复述时调用 \`${id}_tool\`。\n`,
    );
    return root;
  }

  async function bootWith(
    home: string,
  ): Promise<{ registrar: KernelPluginRegistrar; outcomes: readonly KernelPluginOutcome[] }> {
    const registrar = createKernelPluginRegistry();
    registrars.push(registrar);
    const result = await bootKernelPlugins<KernelPluginRegistry>({
      layout: createAgentHomeLayout(home),
      registry: registrar,
      // **逐字照抄两个组合根那一行**：它只转发 id，转发不了包根。
      registryFor: (pluginId) => registrar.forPlugin(pluginId),
      confirm: async () => true,
    });
    return { registrar, outcomes: result.outcomes };
  }

  it('一个声明相对路径的插件装得上，且六类贡献一样不少', async () => {
    const home = makeHome();
    const id = 'relplug';
    const root = plant(home, id, sixWaySource(id, 'prompts'), true);

    const { registrar, outcomes } = await bootWith(home);

    expect(outcomes).toEqual([{ id, loaded: true }]);
    // 拼出来的是**这个包在磁盘上的那个目录**，不是进程的工作目录。
    expect(registrar.promptDirectories.map((one) => one.directory.dir)).toEqual([
      path.join(root, 'prompts'),
    ]);
    expect(registrar.promptDirectories[0]?.directory.origin).toEqual({
      kind: 'plugin',
      plugin: id,
    });
    expect(registrar.toolExtensions).toHaveLength(1);
    expect(registrar.expertSources.map((one) => one.pluginId)).toEqual([id]);
    expect(registrar.commands.map((one) => one.command.name)).toEqual([id]);
    expect(modelVisibleProjectorOf(`${id}.note`)).not.toBeUndefined();
    expect(runInterceptors().map((one) => one.id)).toContain(`${id}.watch`);
  });

  /**
   * **连 `registryFor` 都没给的宿主，相对路径照样拼得上。**
   *
   * 那种宿主拿到的是同一份收集面，只是贡献全记在 `(未绑定)` 名下（那是既有的、
   * 刻意刺眼的降级）。**降级的是署名，不是"这个包装不装得上"**——两件事绑在一起的话，
   * 同一个插件会在一个宿主上装得上、在另一个宿主上装不上，而这正是本组要根除的形态。
   */
  it('宿主没给 registryFor 时也拼得上，只是贡献记在未绑定名下', async () => {
    const home = makeHome();
    const id = 'nobind';
    const root = plant(home, id, promptOnlySource('prompts'), false);
    const registrar = createKernelPluginRegistry();
    registrars.push(registrar);

    await bootKernelPlugins<KernelPluginRegistry>({
      layout: createAgentHomeLayout(home),
      registry: registrar,
      confirm: async () => true,
    });

    expect(registrar.promptDirectories.map((one) => one.directory.dir)).toEqual([
      path.join(root, 'prompts'),
    ]);
    expect(registrar.promptDirectories.map((one) => one.pluginId)).toEqual([UNBOUND_PLUGIN_ID]);
  });

  /**
   * **宿主自己算好的绝对路径照收，而且不会被再拼一次。**
   *
   * 拼第二次的现象是 `<root>/<root>/prompts`：它形状合法、不越界、一路畅通，
   * 直到打开工作区时读不动——那时错误说的是"某个提示词目录读不动"，与"是哪个插件"
   * 之间没有任何一条连线。
   */
  it('绝对路径照收，不会被当成相对路径再拼一次', async () => {
    const home = makeHome();
    const id = 'absplug';
    const absolute = path.join(home, 'plugins', id, 'prompts');
    plant(home, id, promptOnlySource(absolute), false);

    const { registrar, outcomes } = await bootWith(home);

    expect(outcomes).toEqual([{ id, loaded: true }]);
    expect(registrar.promptDirectories.map((one) => one.directory.dir)).toEqual([absolute]);
  });

  /**
   * **拼完必须仍在包根之内。**
   *
   * 与 `entry` / `registers.ui` 同一条规矩（`plugin/manifest.ts` 的
   * `escapesPackageRoot`）：一个包不得拿包外的文件冒充自己的东西。提示词这一档尤其
   * 便宜不得——那些正文**每一次请求都会发给模型**，而它享受的是这个包被批过的授信。
   */
  it('往上越界的相对路径当场拒，一条都进不了收集面', async () => {
    const home = makeHome();
    const id = 'escplug';
    plant(home, id, promptOnlySource('../../etc'), false);

    const { registrar, outcomes } = await bootWith(home);

    expect(outcomes).toEqual([
      { id, loaded: false, code: 'plugin-load-failed', reason: expect.any(String) },
    ]);
    expect(registrar.promptDirectories).toEqual([]);
  });

  it('相对路径里含 \\ 的同样拒：它与 entry / registers.ui 是同一条规矩', async () => {
    const home = makeHome();
    const id = 'sepplug';
    plant(home, id, promptOnlySource('prompts\\extra'), false);

    const { outcomes } = await bootWith(home);

    expect(outcomes).toEqual([
      { id, loaded: false, code: 'plugin-load-failed', reason: expect.any(String) },
    ]);
  });
});

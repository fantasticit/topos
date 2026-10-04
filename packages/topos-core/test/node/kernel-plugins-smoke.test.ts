/**
 * 内核插件注册面的**端到端冒烟**：一个真的 `.mjs` 从磁盘走完整条加载链。
 *
 * > 读清单 → 算整棵包目录树的内容摘要 → 查授信账本 → 宿主确认 → 动态导入 → `activate`
 *
 * ## 为什么这条非有不可
 *
 * 注册面刚从两个方法扩到六个（`topos-plugin-open-surface` §7.2 / §7.3）。四个新方法
 * 各自都有单元用例，但**没有一条用例走完真实的加载链**——而"有定义、有用例、零真实
 * 调用者"正是本仓被点名过五次的招牌病（`CLAUDE.md` 记着 `orphanJobsOf` 那次）。
 * 因此这里一处替身都不用：真目录、真摘要、真账本文件、真的 `import()`、真的工具表、
 * 真的会话日志。**接缝换成替身能证明的只是"我们记得调用了某个方法"。**
 *
 * ## 它只观察，不改造
 *
 * 本文件不碰 `src/` 一个字节。链路上够不着的地方如实记在各条用例的注释里，
 * 那些正是这条冒烟真正的产出。
 */
import { cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  bootKernelPlugins,
  createKernelPluginRegistry,
  type KernelPluginRegistrar,
  type KernelPluginRegistry,
} from '@/composition/kernel-plugins';
import { attachRunInterceptors, runInterceptors } from '@/composition/interceptors';
import { expertsWithPlugins } from '@/composition/plugin-experts';
import { createToolSuite } from '@/composition/tools';
import type { AgentConfig } from '@/composition/agent';
import type { ExpertSource } from '@/expert/types';
import { expandCommandTemplate, resolvePluginCommands } from '@/plugin/commands';
import type { KernelPluginOutcome, PluginLoadNotice } from '@/plugin/loader';
import type { PluginTrustRequest } from '@/plugin/trust';
import { createAgentHomeLayout } from '@/scope/home';
import {
  modelVisibleProjectorOf,
  projectionKeyOf,
  type FabricatedProjectionNotice,
} from '@/session/model-visible';
import type { SessionEvent } from '@/session/types';

import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

/** 夹具插件的包目录。整棵树会被原样拷进临时 `TOPOS_HOME/plugins/`。 */
const FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures/kernel-plugin-smoke',
);

const PLUGIN_ID = 'topos-plugin-smoke';
const TOOL_NAME = 'smoke_echo';
const EXPERT_NAME = 'smoke-analyst';
const NOTE_TYPE = 'topos-plugin-smoke.note';
const INTERCEPTOR_ID = 'topos-plugin-smoke.watch';
const COMMAND_NAME = 'smoke';
/** 与夹具里那份逐字相同。**故意重写一遍**：两侧对不上正是这条冒烟要逮的东西。 */
const NOTE_TEXT = '冒烟插件在这次运行装配完成时记下的一条事实。';

/** 夹具顶层代码往 `globalThis` 上记的那个计数器的键。 */
const TOP_LEVEL_KEY = '__toposSmokeTopLevelRuns';

/** 一份完整的 `AgentConfig`（它继承 `ToolSuiteConfig`，这三个字段就是全部必填项）。 */
const CONFIG: AgentConfig = {
  modelName: 'm',
  deploymentMode: 'workspace-write',
  requiredEnforcement: 'full',
};

interface Booted {
  readonly registrar: KernelPluginRegistrar;
  readonly outcomes: readonly KernelPluginOutcome[];
  readonly notices: readonly PluginLoadNotice[];
  /** 投影器被判「凭空拼接」时报上来的那些。**这条冒烟要求它一直是空的。** */
  readonly fabricated: readonly FabricatedProjectionNotice[];
}

const homes: string[] = [];
const registrars: KernelPluginRegistrar[] = [];
let fixture: AgentFixture | undefined;

/** 夹具顶层代码到此刻跑过几次。**0 就是"这个文件一行都没被执行过"**。 */
function topLevelRuns(): number {
  const value = (globalThis as unknown as Record<string, unknown>)[TOP_LEVEL_KEY];
  return typeof value === 'number' ? value : 0;
}

/**
 * 一次性的 `TOPOS_HOME`。
 *
 * **mkdtemp 之后必须 realpath**：macOS 的 tmpdir 自己就是一条软链（`/var` →
 * `/private/var`），而 Node 的 ESM 加载器在 import 时会把路径解析到真身——于是插件用
 * `import.meta.url` 算出来的目录与我们种它的那个路径差一个前缀，比对的就不是同一件事了。
 */
function makeHome(): string {
  const home = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'topos-plugin-smoke-')));
  homes.push(home);
  return home;
}

/**
 * 把整棵夹具包目录拷进 `<home>/plugins/<插件 id>/`。
 *
 * 拷贝而不是软链：软链会让摘要当场算不出来（`plugin-digest-failed`），
 * 而那条拒绝正是 `node/kernel-plugins.ts` 有意为之的。
 */
function plantPlugin(home: string): string {
  const root = path.join(home, 'plugins', PLUGIN_ID);
  cpSync(FIXTURE, root, { recursive: true });
  return root;
}

/** 走一次真实装配。**不传 `importModule`**：用的就是那个真的动态导入。 */
async function boot(
  home: string,
  confirm?: (request: PluginTrustRequest) => Promise<boolean>,
): Promise<Booted> {
  const fabricated: FabricatedProjectionNotice[] = [];
  const registrar = createKernelPluginRegistry({
    onFabricated: (notice) => fabricated.push(notice),
  });
  registrars.push(registrar);
  const notices: PluginLoadNotice[] = [];
  const result = await bootKernelPlugins<KernelPluginRegistry>({
    layout: createAgentHomeLayout(home),
    registry: registrar,
    registryFor: (pluginId) => registrar.forPlugin(pluginId),
    ...(confirm === undefined ? {} : { confirm }),
    onNotice: (notice) => notices.push(notice),
  });
  return { registrar, outcomes: result.outcomes, notices, fabricated };
}

/** 种一个包、点头同意、装起来。返回收集面。 */
async function bootApproved(): Promise<Booted> {
  const home = makeHome();
  plantPlugin(home);
  return boot(home, async () => true);
}

beforeEach(() => {
  delete (globalThis as unknown as Record<string, unknown>)[TOP_LEVEL_KEY];
});

afterEach(async () => {
  // 进程级表先摘干净：模型可见事件重名即抛，不摘的话下一条用例会集体 PLUGIN_LOAD_FAILED。
  for (const registrar of registrars.splice(0)) {
    registrar.dispose();
  }
  await fixture?.cleanup();
  fixture = undefined;
  for (const home of homes.splice(0)) {
    rmSync(home, { recursive: true, force: true });
  }
});

describe('六类贡献各自真的落到了地方', () => {
  it('工具进了这次装配真正的那张工具表——不是"收集面上有一个函数"', async () => {
    const booted = await bootApproved();
    fixture = await makeAgentFixture({ attempts: [] });

    const suite = createToolSuite(fixture.run, {
      ...CONFIG,
      // 收集面记着"是谁给的"，装配要的只是那件东西本身。
      toolExtensions: booted.registrar.toolExtensions.map((one) => one.extension),
    });

    expect(suite.tools.map((tool) => tool.name)).toContain(TOOL_NAME);
  });

  it('专家经叠加链取得到，且这份贡献记在贡献者名下', async () => {
    const booted = await bootApproved();
    /** 空的基座：这条用例问的是"插件那一层叠上去了没有"。 */
    const base: ExpertSource = { load: async () => null, list: async () => [] };

    const chain = expertsWithPlugins(base, booted.registrar.expertSources);

    expect(booted.registrar.expertSources.map((one) => one.pluginId)).toEqual([PLUGIN_ID]);
    expect(await chain.list()).toEqual([EXPERT_NAME]);
    expect(JSON.parse((await chain.load(EXPERT_NAME)) ?? 'null')).toEqual({
      name: EXPERT_NAME,
      description: expect.any(String),
      tools: [TOOL_NAME],
    });
  });

  /**
   * **这一档到收集面为止**，因为链路到收集面就断了：本条写下时，两个组合根拼
   * `promptDirs` 的地方（命令行 `runtime-scopes.ts`、桌面 `host.ts`）列的都是仓内
   * 能力块各自导出的目录，没有一处读 `registrar.promptDirectories`。因此"这节正文
   * 真的进了系统提示词"在任何一条真实链路上都还断不出来——不是这条冒烟偷懒。
   * 接上那一头的人，判据应当加在这条用例后面，而不是另起一条。
   *
   * **夹具写的是相对路径**（`{ dir: 'prompts' }`，与插件正文资产逐字相同），包根由运行时
   * 拼上去。断言拿它与真实包根比，而不是比一个字面量——那样才看得出收集面收到的确实是
   * **磁盘上那个目录**，而不是一条按谁的工作目录解析都说不准的相对路径。
   */
  it('提示词目录进了收集面，且 origin 被改写成贡献它的插件', async () => {
    const home = makeHome();
    const root = plantPlugin(home);

    const booted = await boot(home, async () => true);

    expect(booted.registrar.promptDirectories).toEqual([
      {
        pluginId: PLUGIN_ID,
        directory: {
          dir: path.join(root, 'prompts'),
          origin: { kind: 'plugin', plugin: PLUGIN_ID },
          // 三方标记：它决定这个目录里的节 id 要不要带前缀（`prompt/watch.ts`）。
          thirdParty: true,
        },
      },
    ]);
  });

  it('命令进了收集面，并且经装配层撞名判定之后真的能展开', async () => {
    const booted = await bootApproved();

    const resolution = resolvePluginCommands({
      builtins: ['help'],
      reservedNames: [],
      sources: [
        { pluginId: PLUGIN_ID, commands: booted.registrar.commands.map((one) => one.command) },
      ],
    });

    expect(booted.registrar.commands.map((one) => one.pluginId)).toEqual([PLUGIN_ID]);
    expect(resolution.rejected).toEqual([]);
    expect(resolution.commands.map((one) => one.name)).toEqual([COMMAND_NAME]);
    expect(expandCommandTemplate(resolution.commands[0]?.action.template ?? '', '一句话')).toBe(
      '请复述：一句话',
    );
  });

  /**
   * 事件与拦截器**一起断**，因为它们本来就是同一件事的两侧：拦截器写下事实，
   * 投影规则把那条事实变成模型看得见的一段话。分开断的话，两边各自"注册上了"
   * 而 `extType` 与 `type` 对不上——这条冒烟就白写了。
   */
  it('拦截器进了进程级表并真的落下事件，投影规则把它原样变成模型历史里的一条消息', async () => {
    const booted = await bootApproved();
    fixture = await makeAgentFixture({ attempts: [] });

    expect(runInterceptors().map((one) => `${one.id}@${one.order}`)).toContain(
      `${INTERCEPTOR_ID}@100`,
    );

    const detach = attachRunInterceptors({ run: fixture.run, config: CONFIG, cache: undefined });
    // 夹具照示例那样没有 await 那次 append（它返回的是 Disposer|undefined），
    // 因此只能等落定。**轮询，不是固定墙钟 sleep**。
    const noted = await vi.waitFor(async () => {
      const events = await fixture!.records();
      const hit = events.find((one) => one.type === 'extension' && one.extType === NOTE_TYPE);
      expect(hit).not.toBeUndefined();
      return hit as SessionEvent;
    });
    detach();

    const project = modelVisibleProjectorOf(projectionKeyOf(noted));
    expect(project?.(noted)).toEqual({
      kind: 'message',
      role: 'user',
      content: [{ kind: 'text', text: NOTE_TEXT }],
    });
    // 守卫一次都没判它凭空拼接——否则上面那条投影根本不会存在，而是 undefined。
    expect(booted.fabricated).toEqual([]);
  });

  it('它实际注册的与它在确认卡片上声明的对得上：没有一条 PLUGIN_UNDECLARED', async () => {
    const booted = await bootApproved();

    expect(booted.outcomes).toEqual([{ id: PLUGIN_ID, loaded: true }]);
    expect(booted.notices.map((one) => one.code)).toEqual(['PLUGIN_KERNEL_LOADED']);
  });
});

describe('禁用/摘除之后进程级那两样整体退场', () => {
  it('dispose 之后模型可见事件与拦截器都不在表上了，且再调一次是空转', async () => {
    const booted = await bootApproved();
    expect(modelVisibleProjectorOf(NOTE_TYPE)).not.toBeUndefined();

    booted.registrar.dispose();

    expect(modelVisibleProjectorOf(NOTE_TYPE)).toBeUndefined();
    expect(runInterceptors().map((one) => one.id)).not.toContain(INTERCEPTOR_ID);

    booted.registrar.dispose();

    expect(modelVisibleProjectorOf(NOTE_TYPE)).toBeUndefined();
    expect(runInterceptors().map((one) => one.id)).not.toContain(INTERCEPTOR_ID);
  });
});

/**
 * 加载顺序：**授信判定必须完整地跑在 `import()` 之前**。
 *
 * 这一条已经有单元用例（那一层把 `importModule` 换成替身，断的是"那个替身没被调"）。
 * 这里断的是同一条约束**在真实链路上**仍然成立，而且换了个更硬的判据：不是"我们没调
 * 那个函数"，是**插件的顶层代码一行都没跑**——那才是 `import()` 真正的代价。
 */
describe('加载顺序：没批过就根本没去 import', () => {
  it('宿主没有确认通道时，插件的顶层代码一行都没跑', async () => {
    const home = makeHome();
    plantPlugin(home);

    const booted = await boot(home);

    expect(topLevelRuns()).toBe(0);
    expect(booted.outcomes).toEqual([
      { id: PLUGIN_ID, loaded: false, code: 'plugin-untrusted', reason: expect.any(String) },
    ]);
    expect(booted.notices.map((one) => one.code)).toEqual(['PLUGIN_UNTRUSTED']);
  });

  it('用户当场点了不同意，六类一样都没进——包括两张进程级表', async () => {
    const home = makeHome();
    plantPlugin(home);

    const booted = await boot(home, async () => false);

    expect(topLevelRuns()).toBe(0);
    expect(booted.registrar.toolExtensions).toEqual([]);
    expect(booted.registrar.expertSources).toEqual([]);
    expect(booted.registrar.promptDirectories).toEqual([]);
    expect(booted.registrar.commands).toEqual([]);
    expect(modelVisibleProjectorOf(NOTE_TYPE)).toBeUndefined();
    expect(runInterceptors().map((one) => one.id)).not.toContain(INTERCEPTOR_ID);
  });

  it('批过之后顶层代码正好跑一次：授信是闸，不是"跑完了再问"', async () => {
    await bootApproved();

    expect(topLevelRuns()).toBe(1);
  });
});

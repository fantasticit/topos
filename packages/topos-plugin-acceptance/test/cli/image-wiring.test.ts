/**
 * **图像那两块真的装到了模型面前**（`@topos/plugin-image-understanding` 与
 * `@topos/plugin-image-generation`）。
 *
 * 凭据与端点来自**共用的那份模型档案**（`<home>/config.json` 的 `models.bindings`，
 * 两块各一个键）——与桌面端读的是同一个文件，因此"我在桌面端指派的图像理解模型"
 * 在命令行里也算数。这条不是顺手写的：模型档案那个文件开篇就写着「三端共读同一份」，
 * 各存一份的下场是同一台机器上要配两遍。
 *
 * **两块互不蕴含**：看图与生图往往不是同一个模型（Claude 全系不生图；GPT-4o 看得了
 * 图，生图要 `gpt-image-1` 走另一个端点）。因此这里有四种组合要守，不是两种。
 *
 * ## 拆包之后这份用例多守一个形态：**某一半静默消失**
 *
 * 两件工具从前由同一个包、同一份配置装出来；现在是两个包各装一件，接线也是两行。
 * 漏掉其中一行的现象是模型手里少一件工具，**一处都不报错**。下面四个 describe
 * 正是那张真值表：只配甲 / 只配乙 / 都不配（/ 旧配置升级上来）。
 *
 * 断言落在两处，而**两处的方向是相反的**：
 *
 *  1. **模型请求的工具表**——`image_describe` 有没有真的到模型手上；
 *  2. **会话日志里 `system.prompt` 的 `sections`**——本包一节提示词都不该有。
 *
 * 第二条从前断的是「`54-vision.md` 那一节装上了」。两个包现在一节提示词都不贡献：
 * 它们从前那两节逐句都是两件工具描述的同义复述，而系统提示词与工具描述
 * 每一轮都发，写两遍就付两遍钱（判据在两个包各自的 `test/no-prompt-section.test.ts`）。
 * 于是这里的判据翻了个面，而**新的这一面更强**：工具在模型手上，提示词里一个字不提它。
 * 用结构化的节清单而不是正文措辞：文案改一次就得改一次用例。
 *
 * 反过来那一半同样要守：**没指派模型档案就整块不装**，而且是"明确的可用状态"而不是崩。
 * 这是绝大多数机器上的常态——装一条问了必然失败的路，模型会反复重试直到把步数耗光。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { SYSTEM_CONFIG_KEY, openSessionLog } from '@topos/core';
import {
  runPluginMigrations,
  stageWorkspaceBundledPluginCatalog,
  startFilesystemPluginRuntimeHost,
  type PluginRuntimeHost,
} from '@topos/plugin-runtime';

import { runCli } from '@cli/cli.js';
import { ENV_KEYS } from '@cli/commands/config.js';
import { createInProcessConnector } from '@cli/commands/connect.js';
import { openProcess, openWorkspace } from '@cli/commands/runtime.js';

import { fakeModel, makeHome, saysTurn } from '@cli-test/fixtures/agent-home.js';
import type { FakeModel, TempHome } from '@cli-test/fixtures/agent-home.js';

import { modelSecretLeaksOf, spyOnSharedExtensions } from '../fixtures/model-secret-probe.js';

const FIXED_TS = 1_700_000_000_000;
const SESSION_ID = 'sess-image';
const homes: TempHome[] = [];
let catalogRoot = '';
let pluginHost: PluginRuntimeHost;

beforeAll(async () => {
  catalogRoot = await mkdtemp(path.join(tmpdir(), 'topos-image-plugin-catalog-'));
  const workspaceRoot = path.resolve(process.cwd(), '../..');
  const selected = ['@topos/plugin-image-understanding', '@topos/plugin-image-generation'];
  const policy = JSON.stringify({
    version: 1,
    profiles: {
      cli: {
        plugins: selected.map((packageName) => ({
          package: packageName,
          trusted: true,
          removable: false,
          nativeCapabilities: [],
        })),
      },
    },
  });
  const catalog = await stageWorkspaceBundledPluginCatalog(
    workspaceRoot,
    policy,
    'cli',
    catalogRoot,
  );
  await writeFile(path.join(catalogRoot, 'plugin-catalog.json'), `${JSON.stringify(catalog)}\n`);
  pluginHost = await startFilesystemPluginRuntimeHost({ bundledRoot: catalogRoot });
});

afterAll(async () => {
  await pluginHost?.revoke();
  await rm(catalogRoot, { recursive: true, force: true });
});

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

/** 用户为哪几块指派了模型。**两块互不蕴含**，见文件头。 */
interface Configured {
  readonly understanding?: boolean;
  readonly generation?: boolean;
  /**
   * 用**旧的两格具名字段**落盘，而不是新的绑定表——模拟一台升级上来的机器。
   *
   * 这一支存在的理由只有一条：**旧配置不许静默失效**。它是这份用例里唯一一处
   * 刻意写旧形态的地方，删掉它，一次把归一逻辑改坏的改动会一路绿到用户机器上。
   */
  readonly legacy?: boolean;
}

/** 往共用档案里写一个档案，并按 `configured` 指派给图像理解 / 图像生成。 */
async function plantProfile(temp: TempHome, configured: Configured): Promise<void> {
  const env = { [ENV_KEYS.home]: temp.home };
  const runtime = openProcess({ home: temp.home, env });
  const assigned = {
    ...(configured.understanding === true ? { 'topos.image-understanding': 'p1' } : {}),
    ...(configured.generation === true ? { 'topos.image-generation': 'p1' } : {}),
  };
  const legacyFields = {
    ...(configured.understanding === true ? { visionId: 'p1' } : {}),
    ...(configured.generation === true ? { imageGenId: 'p1' } : {}),
  };
  try {
    const doc: Record<string, unknown> = {
      currentId: 'p1',
      bindings: configured.legacy === true ? {} : assigned,
      ...(configured.legacy === true ? legacyFields : {}),
      profiles: [
        {
          id: 'p1',
          displayName: '桌面端配的那个',
          baseUrl: 'http://127.0.0.1:8080',
          model: '共用模型',
          fillUsage: [],
        },
      ],
      secrets: { p1: 'sk-共用' },
    };
    await runtime.docs.write(
      SYSTEM_CONFIG_KEY,
      JSON.stringify({ version: 1, models: doc, workspaces: [] }),
    );
    if (configured.legacy === true) {
      await runPluginMigrations(runtime.docs, pluginHost.catalog);
    }
  } finally {
    runtime.dispose();
  }
}

async function runOnce(
  temp: TempHome,
): Promise<{ model: FakeModel; env: Readonly<Record<string, string>> }> {
  const env = temp.env({});
  const model = fakeModel([saysTurn('好')]);
  const errors: string[] = [];
  const code = await runCli(
    ['run', '看看这张图', '--session', SESSION_ID],
    {
      out: () => undefined,
      err: (message) => errors.push(message),
    },
    {
      env,
      now: () => FIXED_TS,
      connect: createInProcessConnector({
        modelTransport: model,
        now: () => FIXED_TS,
        pluginContributions: pluginHost.registry,
      }),
    },
  );
  if (code !== 0) {
    const runtime = openProcess({ home: temp.home, env });
    const workspace = await openWorkspace(runtime, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: false,
    });
    const records = await openSessionLog({
      store: workspace.events,
      sessionId: SESSION_ID,
    }).records();
    workspace.dispose();
    runtime.dispose();
    throw new Error(
      `命令行运行失败（${String(code)}）：${errors.join('\n')}\n${JSON.stringify(records)}`,
    );
  }
  return { model, env };
}

function toolNames(model: FakeModel): readonly string[] {
  return (model.requests[0]?.tools ?? []).map((one) => one.name);
}

/** 本次装配用了哪几节提示词。**结构化**，不看正文一个字。 */
async function sectionsOf(env: Readonly<Record<string, string>>): Promise<readonly string[]> {
  const runtime = openProcess({ home: env[ENV_KEYS.home] as string, env });
  try {
    const workspace = await openWorkspace(runtime, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: false,
    });
    try {
      const records = await openSessionLog({
        store: workspace.events,
        sessionId: SESSION_ID,
      }).records();
      for (const record of records) {
        if (record.value.type === 'system.prompt') {
          return (record.value.sections ?? []).map((one) => one.split(/[\\/]/).pop() ?? one);
        }
      }
      return [];
    } finally {
      workspace.dispose();
    }
  } finally {
    runtime.dispose();
  }
}

describe('指派了图像理解模型的机器', () => {
  it('Wiki owner 缺席时图像理解仍是 active，并留下可选依赖缺席的说明', () => {
    expect(pluginHost.catalog.some((entry) => entry.manifest.id === '@topos/plugin-wiki')).toBe(
      false,
    );
    const imageUnderstanding = pluginHost.catalog.find(
      (entry) => entry.manifest.id === '@topos/plugin-image-understanding',
    );
    expect(imageUnderstanding).toMatchObject({
      state: 'active',
      code: 'PLUGIN_OPTIONAL_DEPENDENCY_MISSING',
    });
    expect(
      pluginHost.registry
        .list('tool')
        .some(
          (record) =>
            record.plugin.id === imageUnderstanding?.manifest.id && record.id === 'image_describe',
        ),
    ).toBe(true);
  });

  it('工具表里有 image_describe，而装配面里没有任何一节是这个包贡献的', async () => {
    const temp = home();
    await plantProfile(temp, { understanding: true });

    const { model, env } = await runOnce(temp);
    const sections = await sectionsOf(env);

    expect(toolNames(model)).toContain('image_describe');
    // 防空头支票：这一轮真的装出了一份提示词，不是整个装配崩了导致下面那条恒真。
    expect(sections.length).toBeGreaterThan(0);
    expect(sections.filter((name) => name.includes('vision') || name.includes('image'))).toEqual(
      [],
    );
  });

  /**
   * **配了图像理解不等于配了图像生成。** 「能识图的模型一般也能生图」不成立：Claude 全系不
   * 生图，GPT-4o 生图要换成 `gpt-image-1` 走另一个端点。装上一条问了必然失败的
   * `image_generate`，模型不会停下来问——它会改描述再试，直到把步数耗光。
   */
  it('没配生图时既没有 image_generate，也没有任何一节提到它', async () => {
    const temp = home();
    await plantProfile(temp, { understanding: true });

    const { model, env } = await runOnce(temp);

    expect(toolNames(model)).not.toContain('image_generate');
    expect(await sectionsOf(env)).not.toContain('55-image-gen.md');
  });
});

/**
 * **命令行照装生图**（这是本宿主的装配决定，理由写在 `runtime.ts` 那个调用点上）。
 * 唯一的降级是明确的：命令行今天对扩展事件是静默丢弃的，所以画完那张卡没人看。
 */
describe('指派了图像生成模型的机器', () => {
  it('工具表里有 image_generate，而装配面里没有任何一节是这个包贡献的', async () => {
    const temp = home();
    await plantProfile(temp, { generation: true });

    const { model, env } = await runOnce(temp);
    const sections = await sectionsOf(env);

    expect(toolNames(model)).toContain('image_generate');
    expect(sections.length).toBeGreaterThan(0);
    expect(sections.filter((name) => name.includes('vision') || name.includes('image'))).toEqual(
      [],
    );
  });

  it('只配了生图就没有 image_describe——两格是两次不同的授权', async () => {
    const temp = home();
    await plantProfile(temp, { generation: true });

    const { model, env } = await runOnce(temp);

    expect(toolNames(model)).not.toContain('image_describe');
    expect(await sectionsOf(env)).not.toContain('54-vision.md');
  });
});

/**
 * **共享配置口袋里一把密钥都不许有**（桌面那侧 `host/image-wire.test.ts` 的同名一条）。
 * 以图像生成插件的身份去摸图像理解的槽：命令行组合根同样不得把明文 apiKey 放进
 * 所有同进程插件共享的 `AgentConfig.extensions`。
 */
describe('别的插件经共享配置拿不到图像理解的模型密钥', () => {
  it('两块都指派时，共享口袋交不出明文 apiKey，而识图工具仍在', async () => {
    const temp = home();
    await plantProfile(temp, { understanding: true, generation: true });
    const spy = spyOnSharedExtensions(pluginHost.registry, '@topos/plugin-image-generation');
    try {
      const { model } = await runOnce(temp);

      expect(toolNames(model)).toContain('image_describe');
      expect(spy.seen.length).toBeGreaterThan(0);
      for (const extensions of spy.seen) {
        expect(
          await modelSecretLeaksOf(
            extensions,
            ['topos.image-understanding', 'topos.image-generation'],
            'sk-共用',
          ),
        ).toEqual([]);
      }
    } finally {
      spy.revoke();
    }
  });
});

describe('两块都没指派的机器', () => {
  /**
   * **整块不装，而不是崩**：摘掉一块得到的必须是一个明确的可用状态
   * （`preview.seam` 那条样板）。这一轮照常跑完、提示词照常装得出来。
   */
  it('一件图像工具都没有，两节也都不在装配面里', async () => {
    const temp = home();
    await plantProfile(temp, {});

    const { model, env } = await runOnce(temp);

    expect(toolNames(model).filter((name) => name.startsWith('image_'))).toEqual([]);
    const sections = await sectionsOf(env);
    expect(
      sections.filter((name) => name === '54-vision.md' || name === '55-image-gen.md'),
    ).toEqual([]);
    // 防空头支票：这一轮真的装出了一份提示词，不是整个装配崩了导致两条都"没有"。
    expect(sections.length).toBeGreaterThan(0);
  });
});

/**
 * **升级上来的机器不许重配一遍。**
 *
 * 这台机器的 `config.json` 里躺着的还是旧的两格具名字段（`visionId` / `imageGenId`），
 * 而代码里那两格已经不存在了。判据落在**模型手里到底有没有那两件工具**，
 * 不落在「文件里有没有那个键」——后者是实现细节，而前者才是用户感受得到的东西：
 * 一次把归一逻辑改坏的改动，现象正是"昨天还能看图，今天说自己看不了"，且不报错。
 */
describe('从旧配置升级上来的机器', () => {
  it('旧的两格照样把两件工具装到模型手里', async () => {
    const temp = home();
    await plantProfile(temp, { understanding: true, generation: true, legacy: true });

    const { model } = await runOnce(temp);

    expect(toolNames(model)).toContain('image_describe');
    expect(toolNames(model)).toContain('image_generate');
  });

  it('旧配置里只配过看图的机器，仍然只有看图那一件', async () => {
    const temp = home();
    await plantProfile(temp, { understanding: true, legacy: true });

    const { model } = await runOnce(temp);

    expect(toolNames(model)).toContain('image_describe');
    expect(toolNames(model)).not.toContain('image_generate');
  });
});

/**
 * **三方插件贡献的提示词节真的进了模型这一次的系统提示词**，以及两个插件的标识
 * 净化后撞车时**两边都不进**。
 *
 * 断言落在模型看得见的那一层，理由与 `kernel-plugin-wiring.test.ts` 一字不差：
 * 注册面收得下、清单读得出、插件页上有它，与「模型这一轮真的读到了那段字」之间
 * 隔着整个组合根。把组合根里合并标志或合并目录的那一行删掉，这里必须当场红。
 *
 * 这条链有两半，缺一半都不响也都不对：
 *
 *  - **只并目录不并标志** → 节里的 `when: plugin.<id>` 引用了一个未声明的标志，
 *    `assemblePrompt` 抛 `UNKNOWN_FLAG`，**整次运行装不出系统提示词**；
 *  - **只并标志不并目录** → 标志在、正文永远不在，而没有任何一处报错。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { pluginPromptFlag } from '@topos/core';
import {
  startFilesystemPluginRuntimeHost,
  type PluginContributionRegistry,
} from '@topos/plugin-runtime';

import { runCli } from '@/cli.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { captureCliPluginGeneration } from '@/commands/plugin-generation.js';
import { openReplSession } from '@/commands/repl-session.js';
import { runReplLoop } from '@/repl/loop.js';

import { fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { FakeModel, TempHome } from '../fixtures/agent-home.js';
import { stageSyntheticPluginCatalog } from '../fixtures/synthetic-plugin-catalog.js';

const FIXED_TS = 1_700_000_000_000;
const SILENT = { out: () => undefined, err: () => undefined };
const homes: TempHome[] = [];
const said: string[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  said.length = 0;
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

/** 提示词 fixture 与生产路径共用同一份标志命名法，避免作用域包前缀漂移。 */
function flagOf(pluginId: string): string {
  return pluginPromptFlag(pluginId);
}

/**
 * 在 `<home>/plugins/<id>/` 下种一个**贡献提示词目录**的内核插件。
 *
 * 入口引不到 `@topos/core`（真机上的形态），它拿到的一切都来自 `activate(registry)`
 * 那一个入参；目录路径由它自己按 `import.meta.url` 算出来。
 */
function plantPromptPlugin(homeDir: string, id: string, body: string): void {
  const root = path.join(homeDir, 'plugins', id);
  const prompts = path.join(root, 'prompts');
  mkdirSync(prompts, { recursive: true });
  const flag = flagOf(id);
  const sectionId = `${flag.slice('plugin.'.length)}.tips`;
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: id,
      version: '1.0.0',
      toposKernel: {
        entry: 'index.mjs',
        registers: { prompts: [{ id: sectionId, order: 60, when: flag }] },
      },
    }),
  );
  // order 落在插件专用区间 [50, 89] 内；`when` 只引用本插件那个合成标志。
  writeFileSync(
    path.join(prompts, '60-tips.md'),
    `---\nid: ${sectionId}\norder: 60\nwhen: ${flag}\n---\n\n${body}\n`,
  );
  writeFileSync(
    path.join(root, 'index.mjs'),
    "import path from 'node:path';\n" +
      "import { fileURLToPath } from 'node:url';\n" +
      'export function activate(registry) {\n' +
      '  const here = path.dirname(fileURLToPath(import.meta.url));\n' +
      "  registry.addPromptDirectory({ dir: path.join(here, 'prompts') });\n" +
      '}\n',
  );
}

async function stagePromptPlugin(root: string, id: string, body: string): Promise<string> {
  const flag = flagOf(id);
  const sectionId = `${flag.slice('plugin.'.length)}.tips`;
  return stageSyntheticPluginCatalog(root, [
    {
      id,
      key: id.replace(/[^A-Za-z0-9_]/gu, '_'),
      declares: { prompts: [{ id: sectionId }] },
      assets: {
        'prompts/60-tips.md': `---\nid: ${sectionId}\norder: 60\nwhen: ${flag}\n---\n\n${body}\n`,
      },
      source: `import path from 'node:path';
import { fileURLToPath } from 'node:url';
export function activate(registrar) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  registrar.register('prompt', ${JSON.stringify(sectionId)}, {
    dir: path.join(here, '..', 'prompts')
  });
}
`,
    },
  ]);
}

async function runOnce(
  temp: TempHome,
  pluginTrust: ((request: unknown) => Promise<boolean>) | undefined,
  sessionId: string,
  pluginContributions?: PluginContributionRegistry,
): Promise<FakeModel> {
  const model = fakeModel([saysTurn('好')]);
  await runCli(['run', '干点活', '--session', sessionId], SILENT, {
    env: temp.env(),
    now: () => FIXED_TS,
    connect: createInProcessConnector({
      modelTransport: model,
      now: () => FIXED_TS,
      onPluginNotice: (line: string) => said.push(line),
      ...(pluginContributions === undefined ? {} : { pluginContributions }),
      ...(pluginContributions === undefined
        ? {}
        : { pluginGeneration: captureCliPluginGeneration(pluginContributions) }),
      ...(pluginTrust === undefined ? {} : { pluginTrust }),
    }),
  });
  return model;
}

/** 模型这一次收到的系统提示词全文。 */
function systemText(model: FakeModel): string {
  return JSON.stringify(model.requests[0]?.messages.find((one) => one.role === 'system') ?? {});
}

const ACME_BODY = '本机装了一台离线检索索引，检索前先确认索引已经就绪。';

describe('命令行组合根：插件贡献的提示词节进得了系统提示词', () => {
  it('点过头之后，那一节的正文出现在模型这一轮的系统提示词里', async () => {
    const temp = home();
    const catalogRoot = await stagePromptPlugin(temp.home, '@fixture/acme-search', ACME_BODY);
    const plugins = await startFilesystemPluginRuntimeHost({ bundledRoot: catalogRoot });

    let model: FakeModel;
    try {
      model = await runOnce(temp, undefined, 'sess-prompt-yes', plugins.registry);
    } finally {
      await plugins.revoke();
    }

    expect(model.requests.length).toBeGreaterThan(0);
    expect(systemText(model)).toContain(ACME_BODY);
  });

  it('没人点头就一个字都不进：提示词这条路同样不绕开授信', async () => {
    const temp = home();
    plantPromptPlugin(temp.home, 'acme-search', ACME_BODY);

    const model = await runOnce(temp, async () => false, 'sess-prompt-no');

    expect(model.requests.length).toBeGreaterThan(0);
    expect(systemText(model)).not.toContain(ACME_BODY);
  });
});

/**
 * **净化后撞车：两边都不装，并说清是哪两个。**
 *
 * `acme-thing` 与 `acme_thing` 映射到同一个标志。挑一个装等于让"谁生效"取决于目录
 * 枚举顺序——换台机器就变，且不报错。
 *
 * 两条断言各守一半：正文一个字都不在（"都不装"），留痕里两个 id 都点得出来
 * （"说清是哪两个"）。**断的是标识不是文案**：`PLUGIN_PROMPT_CONFLICT` 与两个包名
 * 都是结构，措辞怎么改都不影响这条。
 */
describe('命令行组合根：两个插件的标识净化后撞车', () => {
  it('撞车的两边正文都不进系统提示词，且两个包名都被点了名', async () => {
    const temp = home();
    plantPromptPlugin(temp.home, 'acme-thing', '连字符那一位说的话。');
    plantPromptPlugin(temp.home, 'acme_thing', '下划线那一位说的话。');

    const model = await runOnce(temp, async () => true, 'sess-prompt-clash');

    expect(model.requests.length).toBeGreaterThan(0);
    expect(systemText(model)).not.toContain('连字符那一位说的话。');
    expect(systemText(model)).not.toContain('下划线那一位说的话。');
    const conflicts = said.filter((line) => line.includes('PLUGIN_PROMPT_CONFLICT'));
    expect(conflicts.length).toBeGreaterThan(0);
    expect(conflicts.join('\n')).toContain('acme-thing');
    expect(conflicts.join('\n')).toContain('acme_thing');
  });

  /**
   * **撞车不许把整次运行打死。** 处置是"这两个插件的节不装"，不是"装不出提示词"
   * ——后者的现象是用户一次也跑不起来，而他装的那个插件本身完全正常。
   */
  it('撞车之后这一轮照样跑得起来：模型仍然收到了一份系统提示词', async () => {
    const temp = home();
    plantPromptPlugin(temp.home, 'acme-thing', '连字符那一位说的话。');
    plantPromptPlugin(temp.home, 'acme_thing', '下划线那一位说的话。');

    const model = await runOnce(temp, async () => true, 'sess-prompt-clash-alive');

    // 装配成功的判据是"这一轮真的发出去了、且带着一条系统消息"，不是它写了哪几个字。
    expect(model.requests.length).toBeGreaterThan(0);
    expect(model.requests[0]?.messages.some((one) => one.role === 'system')).toBe(true);
  });
});

/**
 * **持续会话那条路也要接**：两条路各开一次工作区，而提示词目录挂在工作区上。
 * 漏掉任何一条的现象都是"有的时候那一节在，有的时候不在"，而用户分不出自己走的
 * 是哪条。
 */
describe('持续会话：插件的提示词节在这条路上也进得来', () => {
  it('插件那一节的正文进了持续会话第一轮的系统提示词', async () => {
    const temp = home();
    const catalogRoot = await stagePromptPlugin(temp.home, '@fixture/acme-search', ACME_BODY);
    const plugins = await startFilesystemPluginRuntimeHost({ bundledRoot: catalogRoot });
    const model = fakeModel([saysTurn('好')]);
    const session = await openReplSession({
      env: temp.env(),
      sessionId: 'sess-repl-prompt',
      now: () => FIXED_TS,
      modelTransport: model,
      pluginContributions: plugins.registry,
      pluginGeneration: captureCliPluginGeneration(plugins.registry),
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
      await plugins.revoke();
    }

    expect(systemText(model)).toContain(ACME_BODY);
  });
});

/**
 * **命名法逐字钉死**（`topos-plugin-open-surface` design §5 的那张表）。
 *
 * 它守的不是"这个函数写得对不对"，而是**这份影子实现与 core 那份真身没有分叉**：
 * 标志要由插件作者亲手写进自己节的 `when:`，一旦两边对同一个 id 算出两个名字，
 * 作者按其中一种写、另一种就永远匹配不上，而只有一侧会报错。
 */
describe('插件标识 → 提示词标志的命名法', () => {
  it('按 design 那张表逐字映射', () => {
    expect(pluginPromptFlag('topos-plugin-weather')).toBe('plugin.topos_plugin_weather');
    expect(pluginPromptFlag('@acme/thing')).toBe('plugin.acme_thing');
  });

  it('连字符与下划线两种写法落到同一个名字——撞车检测存在的全部理由', () => {
    expect(pluginPromptFlag('acme-thing')).toBe(pluginPromptFlag('acme_thing'));
  });
});

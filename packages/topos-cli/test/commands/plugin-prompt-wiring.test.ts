/**
 * **目录插件贡献的提示词节真的进了模型这一次的系统提示词**。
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

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

/** 提示词 fixture 与生产路径共用同一份标志命名法，避免作用域包前缀漂移。 */
function flagOf(pluginId: string): string {
  return pluginPromptFlag(pluginId);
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
      ...(pluginContributions === undefined ? {} : { pluginContributions }),
      ...(pluginContributions === undefined
        ? {}
        : { pluginGeneration: captureCliPluginGeneration(pluginContributions) }),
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
      model = await runOnce(temp, 'sess-prompt-yes', plugins.registry);
    } finally {
      await plugins.revoke();
    }

    expect(model.requests.length).toBeGreaterThan(0);
    expect(systemText(model)).toContain(ACME_BODY);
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

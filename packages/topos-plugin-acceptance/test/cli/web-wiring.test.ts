/**
 * **命令行组合根装网页访问**（桌面那侧见 `host/web-wire.test.ts`）。
 *
 * 目录按发行策略的 `cli` profile 铺，只留本插件：策略里漏了它，这里一件工具都装不出来。
 * 凭据与端点来自共用的模型档案（`<home>/config.json` 的 `models.bindings`）——与桌面端读的是
 * 同一个文件。判据落在模型请求的工具表上。
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { SYSTEM_CONFIG_KEY } from '@topos/core';
import {
  stageWorkspaceBundledPluginCatalog,
  startFilesystemPluginRuntimeHost,
  type PluginRuntimeHost,
} from '@topos/plugin-runtime';
import { WEB_SEARCH_MODEL_SLOT } from '@topos/plugin-web';

import { runCli } from '@cli/cli.js';
import { ENV_KEYS } from '@cli/commands/config.js';
import { createInProcessConnector } from '@cli/commands/connect.js';
import { openProcess } from '@cli/commands/runtime.js';

import { fakeModel, makeHome, saysTurn } from '@cli-test/fixtures/agent-home.js';
import type { FakeModel, TempHome } from '@cli-test/fixtures/agent-home.js';

const FIXED_TS = 1_700_000_000_000;
const homes: TempHome[] = [];
let catalogRoot = '';
let pluginHost: PluginRuntimeHost;

beforeAll(async () => {
  const workspaceRoot = path.resolve(process.cwd(), '../..');
  catalogRoot = await mkdtemp(path.join(tmpdir(), 'topos-web-plugin-catalog-'));
  const distribution = JSON.parse(
    await readFile(path.join(workspaceRoot, 'distribution/topos-plugin-bundles.json'), 'utf8'),
  ) as { profiles: { cli: { plugins: { package: string }[] } } };
  const policy = JSON.stringify({
    version: 1,
    profiles: {
      cli: {
        plugins: distribution.profiles.cli.plugins.filter(
          (plugin) => plugin.package === '@topos/plugin-web',
        ),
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

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

/** 写一份共用档案：`p1` 是主模型，`ds` 是 DeepSeek 渠道；`search` 决定搜索槽指给谁。 */
async function plant(search: 'ds' | 'p1' | undefined): Promise<TempHome> {
  const temp = makeHome();
  homes.push(temp);
  const runtime = openProcess({ home: temp.home, env: { [ENV_KEYS.home]: temp.home } });
  try {
    const models = {
      currentId: 'p1',
      bindings: search === undefined ? {} : { [WEB_SEARCH_MODEL_SLOT.key]: search },
      profiles: [
        {
          id: 'p1',
          displayName: '主模型',
          baseUrl: 'http://127.0.0.1:8080',
          model: 'main',
          fillUsage: [],
        },
        {
          id: 'ds',
          displayName: '搜索档案',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          fillUsage: [],
        },
      ],
      secrets: { p1: 'sk-main', ds: 'sk-search' },
    };
    await runtime.docs.write(
      SYSTEM_CONFIG_KEY,
      JSON.stringify({ version: 1, models, workspaces: [] }),
    );
  } finally {
    runtime.dispose();
  }
  return temp;
}

async function webToolsSeen(temp: TempHome): Promise<readonly string[]> {
  const model: FakeModel = fakeModel([saysTurn('好')]);
  const errors: string[] = [];
  const code = await runCli(
    ['run', '查一下资料', '--session', 'sess-web'],
    { out: () => undefined, err: (message) => errors.push(message) },
    {
      env: temp.env({}),
      now: () => FIXED_TS,
      connect: createInProcessConnector({
        modelTransport: model,
        now: () => FIXED_TS,
        pluginContributions: pluginHost.registry,
      }),
    },
  );
  if (code !== 0) {
    throw new Error(`命令行运行失败（${String(code)}）：${errors.join('\n')}`);
  }
  return (model.requests[0]?.tools ?? [])
    .map((tool) => tool.name)
    .filter((name) => name.startsWith('web_'));
}

describe('命令行组合根装网页访问', () => {
  it('没指派搜索档案：只有 web_fetch', async () => {
    expect(await webToolsSeen(await plant(undefined))).toEqual(['web_fetch']);
  });

  it('指派了 DeepSeek 渠道的档案：两件都在', async () => {
    expect(await webToolsSeen(await plant('ds'))).toEqual(['web_fetch', 'web_search']);
  });

  it('指派了推不出搜索端点的渠道：不装 web_search', async () => {
    expect(await webToolsSeen(await plant('p1'))).toEqual(['web_fetch']);
  });
});

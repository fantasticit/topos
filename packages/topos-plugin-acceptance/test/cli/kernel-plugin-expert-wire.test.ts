import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { startFilesystemPluginRuntimeHost } from '@topos/plugin-runtime';

import { runCli } from '@cli/cli.js';
import { createInProcessConnector } from '@cli/commands/connect.js';
import { captureCliPluginGeneration } from '@cli/commands/plugin-generation.js';
import { callsToolTurn, fakeModel, makeHome, saysTurn } from '@cli-test/fixtures/agent-home.js';
import type { FakeModel, TempHome } from '@cli-test/fixtures/agent-home.js';
import { stageSyntheticPluginCatalog } from '@cli-test/fixtures/synthetic-plugin-catalog.js';

import { createOfficialPluginRuntimeFixture } from '../fixtures/cli-official-plugin-runtime.js';

const FIXED_TS = 1_700_000_000_000;
const SILENT = { out: () => undefined, err: () => undefined };
const homes: TempHome[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => home.cleanup()));
});

function plantExpertPlugin(home: string, id: string, expert: string, about: string): void {
  const root = path.join(home, 'plugins', id);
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

async function stageExpertPlugin(root: string, expert: string, about: string): Promise<string> {
  const config = JSON.stringify({ name: expert, description: about, tools: [] });
  return stageSyntheticPluginCatalog(root, [
    {
      id: '@fixture/catalog-experts',
      key: 'catalog-experts',
      declares: { experts: [{ id: 'fixture-experts' }] },
      source: `export function activate(registrar) {
  const body = ${JSON.stringify(config)};
  registrar.register('expert', 'fixture-experts', {
    load: async (name) => name === ${JSON.stringify(expert)} ? body : null,
    list: async () => [${JSON.stringify(expert)}]
  });
}
`,
    },
  ]);
}

async function runOnce(
  pluginTrust: ((request: unknown) => Promise<boolean>) | undefined,
  sessionId: string,
): Promise<FakeModel> {
  const home = makeHome();
  homes.push(home);
  const plugins = await createOfficialPluginRuntimeFixture(['subagent', 'work']);
  const model = fakeModel([callsToolTurn('c1', 'subagent_experts', {}), saysTurn('好')]);
  try {
    await runCli(['run', '查看可用专家', '--session', sessionId], SILENT, {
      env: home.env(),
      now: () => FIXED_TS,
      connect: createInProcessConnector({
        modelTransport: model,
        now: () => FIXED_TS,
        pluginContributions: plugins.registry,
        ...(pluginTrust === undefined ? {} : { pluginTrust }),
      }),
    });
    return model;
  } finally {
    await plugins.revoke();
  }
}

function fetchedText(model: FakeModel): string {
  return JSON.stringify(model.requests[1]?.messages ?? []);
}

describe('官方 Subagent 经 Work 协作读取 CLI 专家目录', () => {
  it('真实目录插件贡献的专家进入同一代 CLI 专家投影', async () => {
    const home = makeHome();
    homes.push(home);
    const catalogRoot = await stageExpertPlugin(
      home.home,
      'acme-untrusted-expert',
      '只读地检查文件',
    );
    const catalog = await startFilesystemPluginRuntimeHost({ bundledRoot: catalogRoot });
    try {
      const experts = captureCliPluginGeneration(catalog.registry).experts.experts;
      expect(await experts.list()).toContain('acme-untrusted-expert');
      expect(await experts.load('acme-untrusted-expert')).toContain('只读地检查文件');
    } finally {
      await catalog.revoke();
    }
  });

  it('随仓预制专家无需内核插件授信即可查询', async () => {
    const model = await runOnce(undefined, 'sess-builtin');

    expect(fetchedText(model)).toContain('requirement-analyst');
    expect(fetchedText(model)).toContain('ui-designer');
    expect(fetchedText(model)).not.toContain('product-strategy-team');
  });

  it('未获授信的内核插件专家不会进入查询结果', async () => {
    const home = makeHome();
    homes.push(home);
    plantExpertPlugin(home.home, 'acme-experts', 'acme-untrusted-expert', '只读地检查文件');
    const plugins = await createOfficialPluginRuntimeFixture(['subagent', 'work']);
    const model = fakeModel([callsToolTurn('c1', 'subagent_experts', {}), saysTurn('好')]);
    try {
      await runCli(['run', '查看可用专家', '--session', 'sess-expert-no'], SILENT, {
        env: home.env(),
        now: () => FIXED_TS,
        connect: createInProcessConnector({
          modelTransport: model,
          now: () => FIXED_TS,
          pluginContributions: plugins.registry,
          pluginTrust: async () => false,
        }),
      });
    } finally {
      await plugins.revoke();
    }

    expect(fetchedText(model)).not.toContain('acme-untrusted-expert');
  });
});

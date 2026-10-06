import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '@cli/cli.js';
import { createInProcessConnector } from '@cli/commands/connect.js';
import { callsToolTurn, fakeModel, makeHome, saysTurn } from '@cli-test/fixtures/agent-home.js';
import type { FakeModel, TempHome } from '@cli-test/fixtures/agent-home.js';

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

function systemText(model: FakeModel): string {
  return JSON.stringify(
    model.requests[0]?.messages.find((message) => message.role === 'system') ?? {},
  );
}

describe('官方 Subagent 经 Work 协作读取 CLI 专家目录', () => {
  it('授信的内核插件专家可由真实 subagent_experts 查询', async () => {
    const home = makeHome();
    homes.push(home);
    plantExpertPlugin(home.home, 'acme-experts', 'acme-untrusted-expert', '只读地检查文件');
    const plugins = await createOfficialPluginRuntimeFixture(['subagent', 'work']);
    const model = fakeModel([callsToolTurn('c1', 'subagent_experts', {}), saysTurn('好')]);
    try {
      await runCli(['run', '查看可用专家', '--session', 'sess-expert-yes'], SILENT, {
        env: home.env(),
        now: () => FIXED_TS,
        connect: createInProcessConnector({
          modelTransport: model,
          now: () => FIXED_TS,
          pluginContributions: plugins.registry,
          pluginTrust: async () => true,
        }),
      });
    } finally {
      await plugins.revoke();
    }

    expect(fetchedText(model)).toContain('acme-untrusted-expert');
    expect(fetchedText(model)).toContain('只读地检查文件');
    expect(systemText(model)).not.toContain('acme-untrusted-expert');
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

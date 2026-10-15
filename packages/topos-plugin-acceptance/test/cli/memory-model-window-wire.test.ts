import { openSessionLog } from '@topos/core';
import {
  createPluginContributionRegistry,
  type PluginContributionRegistry,
} from '@topos/plugin-runtime';
import { pluginEventType } from '@topos/plugin-contract';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { runCli } from '@cli/cli.js';
import { ENV_KEYS } from '@cli/commands/config.js';
import { createInProcessConnector } from '@cli/commands/connect.js';
import { openProcess, openWorkspace } from '@cli/commands/runtime.js';
import { fakeModel, makeHome, saysTurn } from '@cli-test/fixtures/agent-home.js';
import type { TempHome } from '@cli-test/fixtures/agent-home.js';

import {
  createOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/cli-official-plugin-runtime.js';

const FIXED_TS = 1_700_000_000_000;
const MEMORY_CONTEXT_EVENT = pluginEventType('@topos/plugin-memory', 'context');
const SILENT = { out: () => undefined, err: () => undefined };

const homes: TempHome[] = [];
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await createOfficialPluginRuntimeFixture(['context', 'memory', 'work']);
});

afterAll(async () => {
  await plugins.revoke();
});

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => home.cleanup()));
});

function home(): TempHome {
  const created = makeHome();
  homes.push(created);
  return created;
}

async function withoutMemoryRun(
  owner: PluginContributionRegistry,
): Promise<PluginContributionRegistry> {
  const filtered = createPluginContributionRegistry();
  const plugins = owner.activePlugins();
  for (const plugin of plugins) {
    filtered.beginActivation(plugin, owner.manifestOf(plugin));
  }
  for (const contribution of owner.list()) {
    if (contribution.plugin.id === '@topos/plugin-memory' && contribution.kind === 'run') {
      continue;
    }
    filtered.register(
      contribution.plugin,
      contribution.kind,
      contribution.id,
      contribution.value,
      contribution.declaration,
    );
  }
  for (const plugin of plugins) {
    await filtered.completeActivation(plugin);
  }
  return filtered;
}

async function persistedLimitTokens(
  temp: TempHome,
  env: Readonly<Record<string, string>>,
  sessionId: string,
): Promise<number | undefined> {
  const runtime = openProcess({ home: temp.home, env });
  try {
    const workspace = await openWorkspace(runtime, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: false,
      pluginContributions: plugins.registry,
    });
    try {
      const records = await openSessionLog({ store: workspace.events, sessionId }).records();
      const event = records
        .slice()
        .reverse()
        .find(
          (record) =>
            record.value.type === 'extension' && record.value.extType === MEMORY_CONTEXT_EVENT,
        )?.value;
      if (event?.type !== 'extension' || event.extType !== MEMORY_CONTEXT_EVENT) {
        return undefined;
      }
      const budget = event.payload.budget;
      if (
        typeof budget !== 'object' ||
        budget === null ||
        !('limitTokens' in budget) ||
        typeof budget.limitTokens !== 'number'
      ) {
        throw new Error('Memory 上下文事件没有合法的预算上限。');
      }
      return budget.limitTokens;
    } finally {
      workspace.dispose();
    }
  } finally {
    runtime.dispose();
  }
}

async function runWithContextWindow(
  contextWindow: number | undefined,
  contributions: PluginContributionRegistry = plugins.registry,
): Promise<number | undefined> {
  const temp = home();
  const sessionId = contextWindow === undefined ? 'memory-window-unknown' : 'memory-window-known';
  const env = temp.env(
    contextWindow === undefined ? {} : { [ENV_KEYS.contextWindow]: String(contextWindow) },
  );
  const code = await runCli(['run', '读取相关记忆', '--session', sessionId], SILENT, {
    env,
    now: () => FIXED_TS,
    connect: createInProcessConnector({
      modelTransport: fakeModel([saysTurn('完成')]),
      now: () => FIXED_TS,
      pluginContributions: contributions,
    }),
  });
  expect(code).toBe(0);
  return persistedLimitTokens(temp, env, sessionId);
}

describe('Memory 模型窗口经真实命令行宿主目录接线', () => {
  it('20K 模型窗口把持久 Memory 预算缩放为 1000', async () => {
    expect(await runWithContextWindow(20_000)).toBe(1_000);
  });

  it('未知模型窗口使用 Memory 自身的 1024 缺省，不误吃 Context 的 1M 假定值', async () => {
    expect(await runWithContextWindow(undefined)).toBe(1_024);
  });

  it('Memory owner 的 run contribution 缺席时，CLI 不得静态复活配置或上下文事件', async () => {
    expect(
      await runWithContextWindow(20_000, await withoutMemoryRun(plugins.registry)),
    ).toBeUndefined();
  });
});

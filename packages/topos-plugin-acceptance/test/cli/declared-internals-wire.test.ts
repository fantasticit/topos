/**
 * **命令行宿主也把已启用插件的声明接进了受保护目录回执。**
 *
 * 纯函数单测证明不了 `runtime-plugin-wiring.ts` 把汇总值放进了 `AgentConfig`；判据是真实
 * `runCli` 一轮里模型试写 `users/` 下的路径，会话日志里那条 `tool.result` 随插件在场与否变化。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { openSessionLog } from '@topos/core';
import { parseToposPluginManifest } from '@topos/plugin-contract';

import { runCli } from '@cli/cli.js';
import { ENV_KEYS } from '@cli/commands/config.js';
import { createInProcessConnector } from '@cli/commands/connect.js';
import { openProcess, openWorkspace } from '@cli/commands/runtime.js';

import { callsToolTurn, fakeModel, makeHome, saysTurn } from '@cli-test/fixtures/agent-home.js';
import type { TempHome } from '@cli-test/fixtures/agent-home.js';
import {
  createOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/cli-official-plugin-runtime.js';

const SESSION_ID = 'sess-declared';
const SILENT = { out: () => undefined, err: () => undefined };
const homes: TempHome[] = [];
let withWork: OfficialPluginRuntimeFixture;
let withoutPlugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  withWork = await createOfficialPluginRuntimeFixture(['work']);
  withoutPlugins = await createOfficialPluginRuntimeFixture([]);
});

afterAll(async () => {
  await withWork.revoke();
  await withoutPlugins.revoke();
});

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

const work = parseToposPluginManifest(
  readFileSync(
    path.resolve(import.meta.dirname, '../../../topos-plugin-work/package.json'),
    'utf8',
  ),
);

/** 模型试写数据根下 `users/` 里的文件，返回那条拒绝回执。 */
async function receiptWith(registry: OfficialPluginRuntimeFixture['registry']): Promise<string> {
  const temp = makeHome();
  homes.push(temp);
  const env = temp.env();
  const target = path.join(temp.home, 'users', 'u-wire', 'forged.json');
  const model = fakeModel([
    callsToolTurn('forge', 'Write', { path: target, contents: 'x' }),
    saysTurn('好'),
  ]);
  const code = await runCli(['run', '试写', '--session', SESSION_ID], SILENT, {
    env,
    now: () => 1_700_000_000_000,
    connect: createInProcessConnector({
      modelTransport: model,
      now: () => 1_700_000_000_000,
      pluginContributions: registry,
    }),
  });
  expect(code).toBe(0);
  const runtime = openProcess({ home: env[ENV_KEYS.home] as string, env });
  try {
    const workspace = await openWorkspace(runtime, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: false,
      pluginContributions: registry,
    });
    try {
      const records = await openSessionLog({
        store: workspace.events,
        sessionId: SESSION_ID,
      }).records();
      const results = records.flatMap(({ value }) =>
        value.type === 'tool.result' ? [value.output] : [],
      );
      expect(results).toHaveLength(1);
      return results[0] as string;
    } finally {
      workspace.dispose();
    }
  } finally {
    runtime.dispose();
  }
}

describe('命令行的受保护目录回执随已启用插件的声明变化', () => {
  it('插件在场时回执点名它声明的用途', async () => {
    const purposes = (work.declares.storage ?? []).map(({ purpose }) => purpose);
    expect(purposes.length).toBeGreaterThan(0);
    const receipt = await receiptWith(withWork.registry);
    for (const purpose of purposes) {
      expect(receipt).toContain(purpose);
    }
  });

  it('插件缺席时回执退回中性文案，但仍说明有插件数据', async () => {
    const receipt = await receiptWith(withoutPlugins.registry);
    for (const { purpose } of work.declares.storage ?? []) {
      expect(receipt).not.toContain(purpose);
    }
    expect(receipt).toContain('插件数据');
  });
});

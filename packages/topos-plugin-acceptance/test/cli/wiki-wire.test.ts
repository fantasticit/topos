import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { expandCommandTemplate, parsePluginCommand } from '@topos/core/plugin-commands';
import { WIKI_COMMAND_NAME, WIKI_SCHEMA_FILE } from '@topos/plugin-wiki';
import {
  stageWorkspaceBundledPluginCatalog,
  startFilesystemPluginRuntimeHost,
  type PluginRuntimeHost,
} from '@topos/plugin-runtime';

import { parseArgs } from '@cli/commands/args.js';
import { createInProcessConnector } from '@cli/commands/connect.js';
import { dispatch } from '@cli/commands/dispatch.js';
import { openReplSession } from '@cli/commands/repl-session.js';
import { callsToolTurn, fakeModel, makeHome, saysTurn } from '@cli-test/fixtures/agent-home.js';
import type { TempHome } from '@cli-test/fixtures/agent-home.js';

const FIXED_TS = 1_700_000_000_000;
const homes: TempHome[] = [];
let catalogRoot = '';
let pluginHost: PluginRuntimeHost;

beforeAll(async () => {
  catalogRoot = await mkdtemp(path.join(process.cwd(), '.wiki-plugin-catalog-'));
  const workspaceRoot = path.resolve(process.cwd(), '../..');
  const policy = JSON.stringify({
    version: 1,
    profiles: {
      cli: {
        plugins: [
          {
            package: '@topos/plugin-wiki',
            trusted: true,
            removable: false,
            nativeCapabilities: [],
          },
        ],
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
  await pluginHost.revoke();
  await rm(catalogRoot, { recursive: true, force: true });
});

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => home.cleanup()));
});

function tempHome(): TempHome {
  const home = makeHome();
  homes.push(home);
  return home;
}

describe('知识库插件经统一目录进入命令行组合根', () => {
  it('工具与提示词同时到达模型请求', async () => {
    const home = tempHome();
    // 知识库这一组是延迟加载的：先加载，工具与那一节正文从下一步起才到模型面前。
    const model = fakeModel([
      callsToolTurn('load', 'load_capability', { names: ['wiki'] }),
      saysTurn('好'),
    ]);
    const env = home.env();
    await dispatch(parseArgs(['run', '整理知识库', '--session', 'wiki-cli-wire']), {
      io: { out: () => undefined, err: () => undefined },
      env,
      now: () => FIXED_TS,
      pluginContributions: pluginHost.registry,
      connect: createInProcessConnector({
        modelTransport: model,
        now: () => FIXED_TS,
        pluginContributions: pluginHost.registry,
      }),
    });

    const request = model.requests[1];
    expect((request?.tools ?? []).map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['wiki_init', 'wiki_ingest', 'wiki_organize', 'wiki_status']),
    );
    expect(JSON.stringify(request?.messages ?? [])).toContain(WIKI_SCHEMA_FILE);
  });

  it('斜杠动作从 app-action 贡献进入持续会话命令表', async () => {
    const home = tempHome();
    const session = await openReplSession({
      env: home.env(),
      sessionId: 'wiki-cli-command',
      now: () => FIXED_TS,
      modelTransport: fakeModel([saysTurn('好')]),
      pluginContributions: pluginHost.registry,
    });
    try {
      const commands = session.pluginCommands.sources.flatMap((source) =>
        source.commands.map((command) => parsePluginCommand(command, source.pluginId)),
      );
      const command = commands.find((one) => one.name === WIKI_COMMAND_NAME);
      expect(command?.action.kind).toBe('send');
      expect(expandCommandTemplate(command?.action.template ?? '', '复盘资料')).toContain(
        '复盘资料',
      );
    } finally {
      session.dispose();
    }
  });
});

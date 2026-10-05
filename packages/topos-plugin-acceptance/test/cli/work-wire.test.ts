import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { WORK_TOOL_NAMES } from '@topos/plugin-work';
import {
  stageWorkspaceBundledPluginCatalog,
  startFilesystemPluginRuntimeHost,
  type PluginRuntimeHost,
} from '@topos/plugin-runtime';

import { runCli } from '@cli/cli.js';
import { createInProcessConnector } from '@cli/commands/connect.js';
import { fakeModel, makeHome, saysTurn } from '@cli-test/fixtures/agent-home.js';
import type { TempHome } from '@cli-test/fixtures/agent-home.js';

const FIXED_TS = 1_700_000_000_000;
const homes: TempHome[] = [];
let catalogRoot = '';
let pluginHost: PluginRuntimeHost;

beforeAll(async () => {
  catalogRoot = await mkdtemp(path.join(process.cwd(), '.work-plugin-catalog-'));
  const workspaceRoot = path.resolve(process.cwd(), '../..');
  const policy = JSON.stringify({
    version: 1,
    profiles: {
      cli: {
        plugins: [
          {
            package: '@topos/plugin-work',
            trusted: true,
            removable: false,
            nativeCapabilities: [],
          },
          {
            package: '@topos/plugin-team',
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

function workAssigneeBranches(request: { readonly tools?: readonly unknown[] } | undefined) {
  const tools = (request?.tools ?? []) as readonly {
    readonly name?: string;
    readonly schema?: { readonly properties?: { readonly assignee?: { readonly enum?: unknown } } };
  }[];
  const values = tools.find((tool) => tool.name === 'work_create')?.schema?.properties?.assignee
    ?.enum;
  return Array.isArray(values) ? values : [];
}

const TEAM_MD = [
  '---',
  'name: demo',
  'description: 演示团队',
  'leader: chief-editor',
  '---',
  '',
  '## 团章',
  '',
  '完成交付。',
  '',
  '## 成员',
  '',
  '- 撰稿: writer [可写]',
  '',
].join('\n');

describe('工作项插件经统一目录进入命令行组合根', () => {
  it('工具与两节提示词同时到达模型请求', async () => {
    const home = tempHome();
    const model = fakeModel([saysTurn('好')]);
    const errors: string[] = [];
    await runCli(
      ['run', '整理工作项', '--session', 'work-cli-wire'],
      { out: () => undefined, err: (line) => errors.push(line) },
      {
        env: home.env(),
        now: () => FIXED_TS,
        connect: createInProcessConnector({
          modelTransport: model,
          now: () => FIXED_TS,
          pluginContributions: pluginHost.registry,
        }),
      },
    );

    const request = model.requests[0];
    expect(errors).toEqual([]);
    expect((request?.tools ?? []).map((tool) => tool.name)).toEqual(
      expect.arrayContaining([...WORK_TOOL_NAMES]),
    );
    const messages = JSON.stringify(request?.messages ?? []);
    expect(messages).toContain('工作项是一棵树，不是一张平铺清单');
    expect(messages).toContain('需要审批的工作项，顺序是');
    expect(workAssigneeBranches(request)).not.toContain('member');
  });

  it('选中团队后由真实执行槽把 member 分支送进 work_create schema', async () => {
    const home = tempHome();
    const teamDir = path.join(
      home.home,
      'users',
      'local',
      'workspaces',
      'default',
      'teams',
      'demo',
    );
    await mkdir(teamDir, { recursive: true });
    await writeFile(path.join(teamDir, 'TEAM.md'), TEAM_MD);
    const model = fakeModel([saysTurn('好')]);
    const errors: string[] = [];
    await runCli(
      ['run', '整理团队工作项', '--session', 'team-work-cli-wire'],
      { out: () => undefined, err: (line) => errors.push(line) },
      {
        env: home.env({ TOPOS_TEAM: 'demo' }),
        now: () => FIXED_TS,
        connect: createInProcessConnector({
          modelTransport: model,
          now: () => FIXED_TS,
          pluginContributions: pluginHost.registry,
        }),
      },
    );

    expect(errors).toEqual([]);
    expect(workAssigneeBranches(model.requests[0])).toContain('member');
  });
});

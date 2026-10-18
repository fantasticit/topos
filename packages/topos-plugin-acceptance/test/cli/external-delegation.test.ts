import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, expect, it } from 'vitest';

import { upsertExternalProfile } from '@topos/plugin-external-agent';
import {
  stageWorkspaceBundledPluginCatalog,
  startFilesystemPluginRuntimeHost,
  type PluginRuntimeHost,
} from '@topos/plugin-runtime';

import { runCli } from '@cli/cli.js';
import { closeCliPluginDataScopes } from '@cli/commands/plugin-data-scopes.js';
import { createTurnRunBody } from '@cli/commands/runtime-run-body.js';
import { openProcess, openSession, openWorkspace } from '@cli/commands/runtime-scopes.js';
import { fakeModel, saysTurn } from '@cli-test/fixtures/agent-home.js';
import { externalWireFixture } from '../fixtures/cli-external/external-wire.js';
import { createExternalProcessPlatformFixture } from '../fixtures/cli-external/external-process-platform.js';

let catalogRoot = '';
let pluginHost: PluginRuntimeHost;

async function persistentText(root: string): Promise<string> {
  const parts: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) {
      parts.push(await persistentText(target));
    } else {
      parts.push(await readFile(target, 'utf8').catch(() => ''));
    }
  }
  return parts.join('\n');
}

beforeAll(async () => {
  catalogRoot = await mkdtemp(path.join(os.tmpdir(), 'topos-external-cli-catalog-'));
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
            package: '@topos/plugin-external-agent',
            trusted: true,
            removable: false,
            nativeCapabilities: ['process'],
          },
        ],
      },
    },
  });
  const catalog = await stageWorkspaceBundledPluginCatalog(
    path.resolve(process.cwd(), '../..'),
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

it('Work 在发行 catalog 策略中停用时，固定 External 命令在启动进程前被依赖闭包拒绝', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-disabled-'));
  let modelConnections = 0;
  try {
    const result = await runCli(
      ['run', '执行任务', '--agent', 'codex', '--project', home, '--authorize-external-task'],
      { out() {}, err() {} },
      {
        homedir: home,
        env: {
          TOPOS_HOME: home,
          TOPOS_WORK: '0',
          TOPOS_PLUGIN_CATALOG_ROOT: catalogRoot,
        },
        connect: async () => {
          modelConnections += 1;
          throw new Error('外部会话不得调用原生连接器');
        },
      },
    );

    expect(result).not.toBe(0);
    expect(modelConnections).toBe(0);
    await expect(access(path.join(home, 'external-agent'))).rejects.toThrow();
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('普通 CLI 主运行只经发行 catalog 启动外部进程，下一轮收到持久结果', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-delegate-'));
  const fixture = await externalWireFixture(home);
  const env = { ...process.env, TOPOS_HOME: home, TOPOS_API_KEY: 'TOPOS_SECRET_SENTINEL' };
  const context = openProcess({ home, homedir: home, env, modelTransport: fixture.transport });
  const processPlatform = await createExternalProcessPlatformFixture(context, env, fixture.command);
  const workspace = await openWorkspace(context, {
    userId: 'local',
    workspaceId: 'default',
    createIfMissing: true,
    /*
     * 与运行体同一张贡献表：产线上两者本来就是同一份。从前这里漏了它，插件的提示词目录
     * 不进工作区、那一节静默缺席；延迟加载组引用节 id 之后，缺席会在装配处当场报错（D7）。
     */
    pluginContributions: pluginHost.registry,
  });
  await mkdir(workspace.scope.root, { recursive: true });
  const session = openSession(workspace, 'owner');
  try {
    await upsertExternalProfile(context.docs, {
      id: 'codex',
      name: 'Codex',
      provider: 'codex',
      enabled: true,
      command: fixture.command,
    });
    const body = (runId: string) =>
      createTurnRunBody({
        session,
        runId,
        modelName: 'main',
        prompt: '处理任务',
        sandboxMode: 'danger-full-access',
        requiredEnforcement: 'full',
        env,
        pluginContributions: pluginHost.registry,
        processRunAttachments: Object.freeze({ forPlugin: () => processPlatform.runs }),
      });
    const channel = {
      signal: new AbortController().signal,
      emit() {},
      ask: async () => ({
        type: 'input' as const,
        outcome: 'answered' as const,
        choiceId: 'authorize-task',
      }),
    };

    expect((await body('first')(channel)).status).toBe('ok');
    // 第一步加载外部 Agent 这一组，委派工具从第二步起在表上。
    expect(fixture.requests[0]?.tools?.map((tool) => tool.name)).toContain('load_capability');
    expect(fixture.requests[1]?.tools?.map((tool) => tool.name)).toContain(
      'external_agent_dispatch',
    );
    await expect
      .poll(
        async () =>
          access(path.join(fixture.project, 'started')).then(
            () => true,
            () => false,
          ),
        { timeout: 10_000 },
      )
      .toBe(true);
    await writeFile(path.join(fixture.project, 'release'), '');
    await expect
      .poll(() => persistentText(home), { timeout: 10_000 })
      .toContain('"status":"completed"');
    expect((await body('second')(channel)).status).toBe('ok');
    expect(JSON.stringify(fixture.requests.at(-1)?.messages)).toContain('EXTERNAL_RESULT_PROOF');
    expect(await persistentText(home)).not.toContain('TOPOS_SECRET_SENTINEL');
  } finally {
    await closeCliPluginDataScopes(context);
    await processPlatform.close();
    session.dispose();
    workspace.dispose();
    context.dispose();
    await rm(home, { recursive: true, force: true });
  }
}, 40_000);

it('发行 catalog 中的 External Agent 被部署策略停用时不创建 runtime 或工具', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-external-disabled-'));
  const env = { ...process.env, TOPOS_HOME: home, TOPOS_EXTERNAL_AGENT: '0' };
  const model = fakeModel([saysTurn('已完成')]);
  const context = openProcess({ home, homedir: home, env, modelTransport: model });
  const workspace = await openWorkspace(context, {
    userId: 'local',
    workspaceId: 'default',
    createIfMissing: true,
    /*
     * 与运行体同一张贡献表：产线上两者本来就是同一份。从前这里漏了它，插件的提示词目录
     * 不进工作区、那一节静默缺席；延迟加载组引用节 id 之后，缺席会在装配处当场报错（D7）。
     */
    pluginContributions: pluginHost.registry,
  });
  await mkdir(workspace.scope.root, { recursive: true });
  const session = openSession(workspace, 'owner');
  try {
    const body = createTurnRunBody({
      session,
      runId: 'disabled',
      modelName: 'main',
      prompt: '处理任务',
      sandboxMode: 'danger-full-access',
      requiredEnforcement: 'full',
      env,
      pluginContributions: pluginHost.registry,
    });
    const channel = {
      signal: new AbortController().signal,
      emit() {},
      ask: async () => ({ type: 'input' as const, outcome: 'cancelled' as const }),
    };

    expect((await body(channel)).status).toBe('ok');
    expect(model.requests[0]?.tools?.map((tool) => tool.name)).not.toContain(
      'external_agent_dispatch',
    );
    await expect(access(path.join(home, 'external-agent'))).rejects.toThrow();
  } finally {
    await closeCliPluginDataScopes(context);
    session.dispose();
    workspace.dispose();
    context.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

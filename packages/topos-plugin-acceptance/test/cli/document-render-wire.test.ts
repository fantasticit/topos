/**
 * **命令行宿主上，插件同样自己造出渲染器**（`topos-office-render` tasks 5.4，「平台侧重做」之后）。
 *
 * 命令行源码树一个字都不知道文档渲染：插件从运行贡献拿到的 `ProcessContext` 自建渲染器。
 * 这里用真实发行目录里的插件，替身只在主机事实那一层（只会答版本号的假 `soffice`，经用户级
 * 配置的显式路径交给插件）：可用时 `render_document` 在模型请求的工具表上，不可用时不在。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import {
  stageWorkspaceBundledPluginCatalog,
  startFilesystemPluginRuntimeHost,
  type PluginRuntimeHost,
} from '@topos/plugin-runtime';

import { runCli } from '@cli/cli.js';
import { createInProcessConnector } from '@cli/commands/connect.js';

import { fakeModel, makeHome, saysTurn, type TempHome } from '@cli-test/fixtures/agent-home.js';

import { writeFakeSoffice } from '../fixtures/document-render-host.js';

let catalogRoot = '';
let pluginHost: PluginRuntimeHost;
const homes: TempHome[] = [];

beforeAll(async () => {
  catalogRoot = await mkdtemp(path.join(tmpdir(), 'topos-document-render-catalog-'));
  const policy = JSON.stringify({
    version: 1,
    profiles: {
      cli: {
        plugins: [
          {
            package: '@topos/plugin-document-render',
            trusted: true,
            removable: false,
            nativeCapabilities: [],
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
  await pluginHost?.revoke();
  await rm(catalogRoot, { recursive: true, force: true });
});

afterEach(async () => {
  await Promise.all(homes.splice(0).map((one) => one.cleanup()));
});

/** 把显式路径写进临时数据根的用户级配置（与配置页写的是同一项）。 */
async function configure(home: string, sofficePath: string): Promise<void> {
  await writeFile(
    path.join(home, 'config.json'),
    JSON.stringify({ extensions: { 'topos.document-render': { sofficePath } } }),
  );
}

async function toolNamesWith(available: boolean): Promise<readonly string[]> {
  const temp = makeHome();
  homes.push(temp);
  await configure(
    temp.home,
    available ? await writeFakeSoffice(temp.home) : path.join(temp.home, 'absent', 'soffice'),
  );
  const model = fakeModel([saysTurn('好')]);
  const errors: string[] = [];
  const code = await runCli(
    ['run', '看看这份文档', '--session', 'sess-render'],
    { out: () => undefined, err: (message) => errors.push(message) },
    {
      env: temp.env({}),
      connect: createInProcessConnector({
        modelTransport: model,
        pluginContributions: pluginHost.registry,
      }),
    },
  );
  if (code !== 0) {
    throw new Error(`命令行运行失败（${String(code)}）：${errors.join('\n')}`);
  }
  return (model.requests[0]?.tools ?? []).map((one) => one.name);
}

describe('命令行上的 render_document', () => {
  it('渲染器可用 → 工具在模型手上', async () => {
    expect(await toolNamesWith(true)).toContain('render_document');
  });

  it('渲染器不可用 → 工具不在表上', async () => {
    expect(await toolNamesWith(false)).not.toContain('render_document');
  });
});

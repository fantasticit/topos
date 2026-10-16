/**
 * **命令行组合根也把文档渲染器交到了插件手上**（`topos-office-render` tasks 5.4）。
 *
 * 命令行源码树守着领域无关禁词表（见 `@topos/cli` 的 `layer-boundaries.test.ts`），所以那一侧
 * 只出现格式无关的名字；这里用真实发行目录里的插件验证：渲染器可用时 `render_document` 在
 * 模型请求的工具表上、不可用时不在，且插件拿到的就是 `openProcess` 为这个进程上下文具体化的
 * 那一个实例。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { DocumentRenderer, DocumentRenderStatus } from '@topos/document-render';
import {
  stageWorkspaceBundledPluginCatalog,
  startFilesystemPluginRuntimeHost,
  type PluginRuntimeHost,
} from '@topos/plugin-runtime';

import { runCli } from '@cli/cli.js';
import { createInProcessConnector } from '@cli/commands/connect.js';

import { fakeModel, makeHome, saysTurn, type TempHome } from '@cli-test/fixtures/agent-home.js';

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

function fakeRenderer(status: DocumentRenderStatus, made: DocumentRenderer[]) {
  return (): DocumentRenderer => {
    const renderer: DocumentRenderer = {
      status: async () => status,
      refresh: () => undefined,
      supports: () => true,
      toPdf: async () => new Uint8Array(),
      peekPdf: async () => undefined,
      render: async () => ({ totalPages: 0, pages: [] }),
    };
    made.push(renderer);
    return renderer;
  };
}

async function toolNamesWith(status: DocumentRenderStatus): Promise<{
  readonly names: readonly string[];
  readonly made: number;
}> {
  const temp = makeHome();
  homes.push(temp);
  const model = fakeModel([saysTurn('好')]);
  const made: DocumentRenderer[] = [];
  const errors: string[] = [];
  const code = await runCli(
    ['run', '看看这份文档', '--session', 'sess-render'],
    { out: () => undefined, err: (message) => errors.push(message) },
    {
      env: temp.env({}),
      connect: createInProcessConnector({
        modelTransport: model,
        pluginContributions: pluginHost.registry,
        documentRender: fakeRenderer(status, made),
      }),
    },
  );
  if (code !== 0) {
    throw new Error(`命令行运行失败（${String(code)}）：${errors.join('\n')}`);
  }
  return { names: (model.requests[0]?.tools ?? []).map((one) => one.name), made: made.length };
}

describe('命令行上的 render_document', () => {
  it('渲染器可用 → 工具在模型手上；整轮只具体化了一个渲染器', async () => {
    const { names, made } = await toolNamesWith({
      available: true,
      version: '24.8',
      executable: '/lo',
    });

    expect(names).toContain('render_document');
    expect(made).toBe(1);
  });

  it('渲染器不可用 → 工具不在表上', async () => {
    const { names } = await toolNamesWith({
      available: false,
      reason: 'not-installed',
      message: '尚未找到 LibreOffice。',
    });

    expect(names).not.toContain('render_document');
  });
});

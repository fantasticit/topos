import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { expandCommandTemplate } from '@topos/core/plugin-commands';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import { WIKI_COMMAND_NAME, WIKI_SCHEMA_FILE } from '@topos/plugin-wiki';
import wikiPlugin from '@topos/plugin-wiki/plugin';
import {
  activatePlugin,
  createPluginContributionRegistry,
  type PluginActivation,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';

import { dispatchControl } from '@/control.js';
import { writeDisabledCapabilities } from '@/capability-state.js';
import type { ToposHost } from '@/host.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

const pluginContributions = createPluginContributionRegistry();
const pluginCatalog: PluginRuntimeCatalogEntry[] = [];
let activation: PluginActivation | undefined;

beforeAll(async () => {
  const packageRoot = path.resolve(process.cwd(), '..', 'topos-plugin-wiki');
  const manifest = parseToposPluginManifest(
    await readFile(path.join(packageRoot, 'package.json'), 'utf8'),
  );
  pluginCatalog.push({
    manifest,
    source: 'bundled',
    packageRoot,
    digest: 'fixture-wiki',
    nativeCapabilities: [],
    state: 'active',
  });
  activation = await activatePlugin({
    manifest,
    generation: 1,
    activate: wikiPlugin.activate,
    contributionSink: pluginContributions,
  });
});

afterAll(async () => {
  await activation?.revoke();
});

function callWiki(host: ToposHost, method: string, params: Record<string, unknown>) {
  const owner = pluginCatalog[0];
  if (owner === undefined) {
    throw new Error('知识库插件未进入验收目录。');
  }
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: method,
    method: 'plugin.call',
    params: { pluginId: owner.manifest.id, method, params },
  });
}

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'wiki-recording',
    requests,
    async *stream(request): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `wiki-message-${String(requests.length)}` };
      if (requests.length === 1) {
        // 知识库这一组是延迟加载的：先加载，工具与那一节正文从下一步起才到模型面前。
        yield { type: 'tool_call_start', callId: 'load', name: 'load_capability' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'load',
          partialJson: JSON.stringify({ names: ['wiki'] }),
        };
        yield { type: 'tool_call_end', callId: 'load' };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '已处理。' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

async function modelRequest(disabled = false): Promise<TransportRequest> {
  const transport = recordingTransport();
  await withHost(
    async (host) => {
      await provisionModel(host);
      if (disabled) {
        await writeDisabledCapabilities(host.process.docs, new Set(['wiki']));
      }
      await openWorkspace(host);
      await host.createSession('wiki-agent', 'w1');
      await host.submit('wiki-agent', '整理知识库', 'workspace-write');
      await new Promise<void>((resolve) => {
        const stop = host.onEnvelope((envelope) => {
          if (envelope.type === 'status' && envelope.phase === 'idle') {
            stop();
            resolve();
          }
        });
      });
    },
    { transport, pluginContributions, pluginCatalog },
  );
  // 加载之后的那一步（停用时加载工具不在表上，只有一步）。
  const request = transport.requests.at(-1);
  if (request === undefined) {
    throw new Error('模型未收到知识库插件验收请求。');
  }
  return request;
}

describe('知识库插件经通用宿主边界接线', () => {
  it('工具与提示词只由目录贡献进入模型，并随能力开关同进同出', async () => {
    const enabled = await modelRequest();
    const toolNames = (enabled.tools ?? []).map((tool) => tool.name);
    const system = JSON.stringify(enabled.messages.find((message) => message.role === 'system'));
    const delivered = JSON.stringify(enabled.messages.filter((message) => message.role === 'tool'));
    expect(toolNames).toEqual(
      expect.arrayContaining(['wiki_init', 'wiki_ingest', 'wiki_organize', 'wiki_status']),
    );
    // 那一节正文随加载结果送达，不常驻系统提示词。
    expect(delivered).toContain(WIKI_SCHEMA_FILE);
    expect(system).not.toContain(WIKI_SCHEMA_FILE);

    const disabled = await modelRequest(true);
    expect(
      (disabled.tools ?? []).map((tool) => tool.name).filter((name) => name.startsWith('wiki_')),
    ).toEqual([]);
    expect(JSON.stringify(disabled.messages)).not.toContain(WIKI_SCHEMA_FILE);
  });

  it('斜杠动作从 app-action 贡献进入通用命令表，并随能力开关消失', async () => {
    await withHost(
      async (host) => {
        const list = async () => {
          const response = await dispatchControl(host, {
            jsonrpc: '2.0',
            id: 'wiki-commands',
            method: 'plugin.commands',
          });
          if (!('result' in response)) {
            throw new Error(`读取插件动作失败：${JSON.stringify(response)}`);
          }
          return response.result as {
            readonly commands: readonly {
              readonly name: string;
              readonly action: { readonly kind: string; readonly template: string };
            }[];
          };
        };
        const command = (await list()).commands.find((one) => one.name === WIKI_COMMAND_NAME);
        expect(command?.action.kind).toBe('send');
        expect(expandCommandTemplate(command?.action.template ?? '', '复盘资料')).toContain(
          '复盘资料',
        );

        await writeDisabledCapabilities(host.process.docs, new Set(['wiki']));
        expect((await list()).commands.map((one) => one.name)).not.toContain(WIKI_COMMAND_NAME);
      },
      { pluginContributions, pluginCatalog },
    );
  });

  it('只经 plugin.call 完成快照、改名、删除和工作区隔离', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host, 'one');
        await openWorkspace(host, 'two');
        const first = await host.workspaceOf('one');
        const second = await host.workspaceOf('two');
        await mkdir(path.join(first.scope.root, 'wiki/gen'), { recursive: true });
        await mkdir(path.join(second.scope.root, 'wiki'), { recursive: true });
        await writeFile(path.join(first.scope.root, 'wiki/gen/alpha.md'), '# Alpha\n[[beta]]');
        await writeFile(path.join(second.scope.root, 'wiki/source.txt'), 'two');

        const snapshot = await callWiki(host, 'wiki.snapshot', { workspaceId: 'one' });
        expect(snapshot).toMatchObject({
          result: {
            initialized: true,
            pages: [{ path: 'gen/alpha.md' }],
            links: [{ to: null }],
          },
        });
        expect(await callWiki(host, 'wiki.snapshot', { workspaceId: 'missing' })).toMatchObject({
          result: { initialized: false, pages: [] },
        });
        expect(
          await callWiki(host, 'wiki.rename', {
            workspaceId: 'one',
            path: 'gen/alpha.md',
            name: 'beta.md',
          }),
        ).toMatchObject({ result: { path: 'gen/beta.md' } });
        expect(
          await callWiki(host, 'wiki.delete', {
            workspaceId: 'one',
            path: 'gen/beta.md',
            confirmed: false,
          }),
        ).toHaveProperty('error');
        expect(
          await callWiki(host, 'wiki.delete', {
            workspaceId: 'one',
            path: 'gen/beta.md',
            confirmed: true,
          }),
        ).toMatchObject({ result: { deleted: true } });
        expect(await readFile(path.join(second.scope.root, 'wiki/source.txt'), 'utf8')).toBe('two');
      },
      { pluginContributions, pluginCatalog },
    );
  });

  it('图片读取仍由插件兑现，宿主只提供工作区定位', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host, 'one');
        const root = (await host.workspaceOf('one')).scope.root;
        const raw = path.join(root, 'wiki/raw');
        const png = Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=',
          'base64',
        );
        await mkdir(raw, { recursive: true });
        await writeFile(path.join(raw, 'image.png'), png);

        expect(
          await callWiki(host, 'wiki.image', { workspaceId: 'one', path: 'raw/image.png' }),
        ).toHaveProperty('result', `data:image/png;base64,${png.toString('base64')}`);
        expect(
          await callWiki(host, 'wiki.image', { workspaceId: 'one', path: '../image.png' }),
        ).toHaveProperty('error');
      },
      { pluginContributions, pluginCatalog },
    );
  });
});

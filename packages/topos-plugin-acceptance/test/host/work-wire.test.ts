import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import { WORK_TOOL_NAMES } from '@topos/plugin-work';
import workPlugin from '@topos/plugin-work/plugin';
import {
  activatePlugin,
  createPluginContributionRegistry,
  type PluginActivation,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';

import { writeDisabledCapabilities } from '@/capability-state.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

const pluginContributions = createPluginContributionRegistry();
const pluginCatalog: PluginRuntimeCatalogEntry[] = [];
let activation: PluginActivation | undefined;

beforeAll(async () => {
  const packageRoot = path.resolve(process.cwd(), '..', 'topos-plugin-work');
  const manifest = parseToposPluginManifest(
    await readFile(path.join(packageRoot, 'package.json'), 'utf8'),
  );
  pluginCatalog.push({
    manifest,
    source: 'bundled',
    packageRoot,
    digest: 'fixture-work',
    nativeCapabilities: [],
    state: 'active',
  });
  activation = await activatePlugin({
    manifest,
    generation: 1,
    activate: workPlugin.activate,
    contributionSink: pluginContributions,
  });
});

afterAll(async () => {
  await activation?.revoke();
});

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'work-recording',
    requests,
    async *stream(request): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: 'work-message' };
      yield { type: 'text_delta', text: '已处理。' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

async function modelRequest(disabled = false): Promise<TransportRequest> {
  const transport = recordingTransport();
  const envelopes: unknown[] = [];
  await withHost(
    async (host) => {
      await provisionModel(host);
      if (disabled) {
        await writeDisabledCapabilities(host.process.docs, new Set(['work']));
      }
      await openWorkspace(host);
      await host.createSession('work-agent', 'w1');
      const idle = new Promise<void>((resolve) => {
        const stop = host.onEnvelope((envelope) => {
          envelopes.push(envelope);
          if (envelope.type === 'status' && envelope.phase === 'idle') {
            stop();
            resolve();
          }
        });
      });
      await host.submit('work-agent', '整理工作项', 'workspace-write');
      await idle;
    },
    { transport, pluginContributions, pluginCatalog },
  );
  const request = transport.requests[0];
  if (request === undefined) {
    throw new Error(`模型未收到工作项插件验收请求：${JSON.stringify(envelopes)}`);
  }
  return request;
}

describe('工作项插件经通用宿主边界接线', () => {
  it('工具与两节提示词只由目录贡献进入模型，并随能力开关同进同出', async () => {
    const enabled = await modelRequest();
    expect((enabled.tools ?? []).map((tool) => tool.name)).toEqual(
      expect.arrayContaining([...WORK_TOOL_NAMES]),
    );
    const enabledSystem = JSON.stringify(
      enabled.messages.find((message) => message.role === 'system'),
    );
    // 结构判据：两节的标题与第一件工具名，不钉具体句子（句子随改字漂移，节与工具不随）。
    expect(enabledSystem).toContain('## 工作项');
    expect(enabledSystem).toContain('## 审批');
    expect(enabledSystem).toContain('`work_create`');

    const disabled = await modelRequest(true);
    expect(
      (disabled.tools ?? []).map((tool) => tool.name).filter((name) => name.startsWith('work_')),
    ).toEqual([]);
    const disabledSystem = JSON.stringify(
      disabled.messages.find((message) => message.role === 'system'),
    );
    expect(disabledSystem).not.toContain('## 工作项');
    expect(disabledSystem).not.toContain('## 审批');
  });
});

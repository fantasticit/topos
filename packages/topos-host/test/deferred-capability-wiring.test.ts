/**
 * **桌面组合根：插件 manifest 声明的延迟加载组在真实装配路径里生效**。
 *
 * 走真 `defaultDriver`：宿主 → `pluginWiringOf` → `createAgent` → 循环 → 传输层。断言落在
 * 传输层收到的请求上：首个请求的工具表里没有组内工具、有加载工具，系统提示词有索引行、
 * 没有那一节的正文；加载之后的下一个请求里组内工具带着完整定义出现。把组合根里接
 * `deferredToolGroups` 的那一行删掉，这里必须当场红。夹具是中性的「示例插件甲」。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DEFERRED_FALLBACK_NOTICE_CODE, openSessionLog, pluginPromptFlag } from '@topos/core';
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import type { ToposHost } from '@/host.js';

import { openWorkspace, provisionModel, withHost } from './support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from './synthetic-plugin.js';

const PLUGIN = '@fixture/example-deferred';
const BODY = '示例插件甲的使用说明：先列出条目，再逐条处理。';
const SUMMARY = '示例能力甲的一句话说明。';
const SCHEMA = {
  type: 'object',
  properties: { mode: { type: 'string', enum: ['a', 'b'] } },
  required: ['mode'],
} as const;
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const scratch: string[] = [];

afterEach(() => {
  for (const dir of scratch.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function promptDir(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-deferred-host-'));
  scratch.push(root);
  fs.writeFileSync(
    path.join(root, '60-example.md'),
    `---\nid: example-section\norder: 60\nwhen: ${pluginPromptFlag(PLUGIN)}\n---\n\n${BODY}\n`,
  );
  return root;
}

async function fixturePlugin(prompts: readonly string[] = ['example-section']) {
  const manifest = syntheticPluginManifest({
    id: PLUGIN,
    key: 'example-deferred',
    protocol: '1.10',
    tools: [{ id: 'example_lookup' }],
    deferred: [{ id: 'example', summary: SUMMARY, tools: ['example_lookup'], prompts }],
  });
  const registry = createPluginContributionRegistry();
  const identity = { id: PLUGIN, version: manifest.version, generation: 1 };
  registry.beginActivation(identity, manifest);
  registry.register(identity, 'prompt', 'example-section', { dir: promptDir() });
  registry.register(
    identity,
    'tool',
    'example_lookup',
    {
      toolExtension: () => [
        {
          name: 'example_lookup',
          description: '示例工具甲',
          inputSchema: SCHEMA,
          execute: async () => ({ ok: true, output: '完成' }),
        },
      ],
    },
    manifest.declares.tools[0],
  );
  await registry.completeActivation(identity);
  return { catalog: syntheticPluginCatalog([manifest]), registry };
}

function scripted(requests: TransportRequest[]): ModelTransport {
  let turn = 0;
  return {
    id: 'recording',
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      turn += 1;
      yield { type: 'message_start', messageId: `m${String(turn)}` };
      if (turn === 1) {
        yield { type: 'tool_call_start', callId: 'c1', name: 'load_capability' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'c1',
          partialJson: JSON.stringify({ names: ['example'] }),
        };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function idle(host: ToposHost): Promise<void> {
  return new Promise<void>((resolve) => {
    const stop = host.onEnvelope((envelope) => {
      if (envelope.type === 'status' && envelope.phase === 'idle') {
        stop();
        resolve();
      }
    });
  });
}

describe('桌面组合根：延迟加载组接上了', () => {
  it('首步只广告加载工具与索引；加载之后下一步出现组内工具的完整定义', async () => {
    const requests: TransportRequest[] = [];
    const plugin = await fixturePlugin();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s-deferred', 'w1');
        const done = idle(host);
        await host.submit('s-deferred', '干点活', 'workspace-write');
        await done;
      },
      {
        transport: scripted(requests),
        pluginCatalog: plugin.catalog,
        pluginContributions: plugin.registry,
      },
    );

    const first = (requests[0]?.tools ?? []).map((tool) => tool.name);
    const system = JSON.stringify(requests[0]?.messages.find((one) => one.role === 'system'));
    expect(first).toContain('load_capability');
    expect(first).not.toContain('example_lookup');
    expect(system).toContain(SUMMARY);
    expect(system).not.toContain(BODY);
    const lookup = requests[1]?.tools?.find((tool) => tool.name === 'example_lookup');
    expect(lookup?.schema).toEqual(SCHEMA);
  });
});

describe('桌面组合根：声明写错的组退回常驻并留痕', () => {
  it('组引用了不存在的节：运行照常，组内工具从第一步就在表上，会话日志里有一条留痕', async () => {
    const requests: TransportRequest[] = [];
    const plugin = await fixturePlugin(['no-such-section']);
    let notices: readonly string[] = [];
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s-fallback', 'w1');
        const done = idle(host);
        await host.submit('s-fallback', '干点活', 'workspace-write');
        await done;
        const workspace = await host.workspaceOf('w1');
        notices = (
          await openSessionLog({ store: workspace.events, sessionId: 's-fallback' }).records()
        ).flatMap(({ value }) =>
          value.type === 'session.notice' && value.code === DEFERRED_FALLBACK_NOTICE_CODE
            ? [value.message]
            : [],
        );
      },
      {
        transport: scripted(requests),
        pluginCatalog: plugin.catalog,
        pluginContributions: plugin.registry,
      },
    );

    const first = (requests[0]?.tools ?? []).map((tool) => tool.name);
    expect(first).toContain('example_lookup');
    expect(first).not.toContain('load_capability');
    expect(notices).toEqual([expect.stringContaining('no-such-section')]);
  });
});

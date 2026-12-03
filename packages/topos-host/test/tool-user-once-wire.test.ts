/**
 * **工具声明侧的单次放行与操作说明，从宿主提交入口一路到宿主发出的请求帧。**
 *
 * 走真 `defaultDriver`：宿主 → 插件装配 → 循环 → 审批闸门 → 宿主权限应答通道 → 帧。夹具是中性的
 * 「示例插件甲」贡献的「示例工具甲」，它声明对每次调用都只认单次放行，并给出一句操作说明。
 * 断言落在宿主真正发出的 `request` 帧上：三个新字段都在、候选只有「允许一次」；经宿主应答允许后
 * 工具执行一次。管线不带 `userOnce`、`requestOf` 不带字段或出帧白名单漏字段，这里都会红。
 */
import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, PermissionRequest } from '@topos/core';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import type { ToposHost } from '@/host.js';

import { openWorkspace, provisionModel, withHost } from './support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from './synthetic-plugin.js';

const PLUGIN = '@fixture/example-once';
const TOOL = 'example_once';
const TITLE = '示例工具甲';
const ACTION = '处理条目 7';
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

async function fixturePlugin(executed: unknown[]) {
  const descriptor = {
    id: TOOL,
    title: TITLE,
    icon: { kind: 'symbol', name: 'plug' },
    presentation: { kind: 'descriptor', version: 1, tone: 'indigo' },
  };
  const tools: readonly { readonly id: string }[] = [descriptor];
  const manifest = syntheticPluginManifest({ id: PLUGIN, key: 'example-once', tools });
  const registry = createPluginContributionRegistry();
  const identity = { id: PLUGIN, version: manifest.version, generation: 1 };
  registry.beginActivation(identity, manifest);
  registry.register(
    identity,
    'tool',
    TOOL,
    {
      toolExtension: () => [
        {
          name: TOOL,
          description: TITLE,
          inputSchema: { type: 'object', properties: { n: { type: 'number' } } },
          security: {
            effect: 'external',
            userOnceOf: () => true,
            actionOf: () => ACTION,
          },
          execute: async (input: unknown) => {
            executed.push(input);
            return { ok: true, output: '完成' };
          },
        },
      ],
    },
    manifest.declares.tools[0],
  );
  await registry.completeActivation(identity);
  return { catalog: syntheticPluginCatalog([manifest]), registry };
}

function scripted(): ModelTransport {
  let turn = 0;
  return {
    id: 'recording',
    async *stream(): AsyncIterable<ModelStreamChunk> {
      turn += 1;
      yield { type: 'message_start', messageId: `m${String(turn)}` };
      if (turn === 1) {
        yield { type: 'tool_call_start', callId: 'c1', name: TOOL };
        yield { type: 'tool_call_input_delta', callId: 'c1', partialJson: '{"n":7}' };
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

interface RequestFrameLike {
  readonly kind?: string;
  readonly id?: string;
  readonly request?: PermissionRequest;
}

/** 订阅会话的帧：收到权限请求帧就记下并按第一个候选答允许；这一轮跑起来又回到空闲即结束。 */
function answerAndSettle(host: ToposHost, sessionId: string, seen: PermissionRequest[]) {
  return new Promise<void>((resolve) => {
    let ran = false;
    const listener = (envelope: Parameters<Parameters<ToposHost['onEnvelope']>[0]>[0]): void => {
      if (envelope.type === 'status' && envelope.sessionId === sessionId) {
        ran ||= envelope.phase === 'running';
        if (ran && envelope.phase === 'idle') {
          stop();
          resolve();
        }
        return;
      }
      if (envelope.type !== 'frame') {
        return;
      }
      const frame = envelope.frame as RequestFrameLike;
      if (frame.kind !== 'request' || frame.request?.type !== 'permission') {
        return;
      }
      const request = frame.request;
      seen.push(request);
      // 应答通道先发帧、再停槽（`permission-responder.ts`），两步同在一个同步段里：等这一段走完再答。
      queueMicrotask(() =>
        host.answerRequest(sessionId, frame.id ?? '', {
          type: 'permission',
          decision: 'allowed-once',
          candidateId: request.candidates?.[0]?.id ?? 'missing',
        }),
      );
    };
    const stop = host.onEnvelope(listener);
    host.attach(listener, sessionId, 0);
  });
}

describe('宿主提交入口：工具声明的单次放行与操作说明', () => {
  it('请求帧带操作说明、单次放行标记与工具展示名，候选只有允许一次；允许后执行一次', async () => {
    const executed: unknown[] = [];
    const seen: PermissionRequest[] = [];
    const plugin = await fixturePlugin(executed);
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s-once', 'w1');
        const settled = answerAndSettle(host, 's-once', seen);
        await host.submit('s-once', '开始', 'workspace-write');
        await settled;
      },
      {
        transport: scripted(),
        pluginCatalog: plugin.catalog,
        pluginContributions: plugin.registry,
      },
    );

    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ action: ACTION, userOnce: true, toolTitle: TITLE });
    expect(seen[0]?.candidates?.map(({ action, scope }) => ({ action, scope }))).toEqual([
      { action: 'allow', scope: 'call' },
    ]);
    expect(executed).toEqual([{ n: 7 }]);
  });
});

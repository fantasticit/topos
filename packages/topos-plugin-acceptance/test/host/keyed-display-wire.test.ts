/**
 * 命名空间扩展帧的键控替换与吸收工具卡穿过真实 Host（G2 / U6）。
 *
 * 两个合成插件各注册一件工具：A 的工具先后发两张同键卡片、第二张吸收自己这次调用；
 * B 的工具发一张卡片、试图吸收 A 的调用。帧从真实 Host 出来（实时回执带 owner），
 * 进 App 转录后：A 只剩最新那张卡、A 的工具卡被藏；B 的卡片藏不掉 A 之外的任何东西，
 * B 自己的工具卡照常上屏。首个生产键控生产者是 C4。
 */
import { describe, expect, it } from 'vitest';

import {
  parseServerFrame,
  unknownAgentEvent,
  type ModelStreamChunk,
  type ModelTransport,
  type ServerFrame,
  type TransportRequest,
} from '@topos/core/protocol';
import type { Tool, ToolSuiteConfig } from '@topos/core';
import { applyFrame, emptyTranscript, surfaceRows } from '@topos/app/transcript';
import { parseToposPluginManifest, pluginEventType } from '@topos/plugin-contract';
import { toolExtensionContribution } from '@topos/plugin-node-api';

import type { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';
import { startRuntimePlugins } from '@host-test/runtime-plugins.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

const SESSION_ID = 'keyed-display';
const OWNER_A = '@fixture/keyed-board-a';
const OWNER_B = '@fixture/keyed-board-b';
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

function manifestOf(id: string, key: string, tool: string) {
  return parseToposPluginManifest(
    JSON.stringify({
      name: id,
      version: '0.0.1',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key,
          title: key,
          description: `${key} fixture`,
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [
            {
              id: tool,
              title: '合成看板',
              icon: { kind: 'symbol', name: 'puzzle' },
              presentation: { kind: 'descriptor', version: 1, tone: 'cyan' },
            },
          ],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      },
    }),
  );
}

/** 工具执行时经运行的事件出口发命名空间卡片；`absorb` 由模型在入参里点名。 */
function boardTool(owner: string, name: string, titles: readonly string[]) {
  return toolExtensionContribution(({ config }): readonly Tool[] => [
    {
      name,
      description: '合成看板',
      inputSchema: {
        type: 'object',
        properties: { absorb: { type: 'string' }, key: { type: 'string' } },
      },
      execute: async (input) => {
        const { absorb, key } = input as { readonly absorb?: string; readonly key: string };
        const type = pluginEventType(owner, 'board');
        titles.forEach((title, index) => {
          (config as ToolSuiteConfig).events?.(
            unknownAgentEvent(type, {
              type,
              display: {
                title,
                key,
                ...(index === titles.length - 1 && absorb !== undefined
                  ? { absorbsToolCallId: absorb }
                  : {}),
              },
            }),
          );
        });
        return { ok: true, output: '完成' };
      },
    },
  ]);
}

function transport(): ModelTransport {
  let turn = 0;
  return {
    id: 'keyed-display',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const current = turn;
      turn += 1;
      yield { type: 'message_start', messageId: `m${String(current)}` };
      if (current === 0) {
        // A 吸收自己这次调用；A 的第二次调用不吸收；B 试图吸收 A 的第二次调用。
        for (const [callId, name, input] of [
          ['call-a', 'board_a', { absorb: 'call-a', key: 'k1' }],
          ['call-a2', 'board_a', { key: 'k2' }],
          ['call-b', 'board_b', { absorb: 'call-a2', key: 'k1' }],
        ] as const) {
          yield { type: 'tool_call_start', callId, name };
          yield { type: 'tool_call_input_delta', callId, partialJson: JSON.stringify(input) };
          yield { type: 'tool_call_end', callId };
        }
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '完成' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function envelopeFrames(envelope: AgentEnvelope): readonly unknown[] {
  if (envelope.type === 'frame') {
    return [envelope.frame];
  }
  return envelope.type === 'frames' ? envelope.frames : [];
}

function framesOf(envelopes: readonly AgentEnvelope[]): readonly ServerFrame[] {
  return envelopes.flatMap(envelopeFrames).flatMap((value) => {
    const decoded = parseServerFrame(value);
    return decoded.ok ? [decoded.frame] : [];
  });
}

async function runToIdle(host: ToposHost, seen: AgentEnvelope[]): Promise<void> {
  await new Promise<void>((resolve) => {
    let running = false;
    const listener = (envelope: AgentEnvelope): void => {
      seen.push(envelope);
      if (envelope.type !== 'status' || envelope.sessionId !== SESSION_ID) {
        return;
      }
      if (envelope.phase === 'running') {
        running = true;
      } else if (running && envelope.phase === 'idle') {
        stop();
        resolve();
      }
    };
    const stop = host.onEnvelope(listener);
    host.attach(listener, SESSION_ID);
    void host.submit(SESSION_ID, '更新看板', 'workspace-write');
  });
}

describe('命名空间扩展帧穿过真实 Host 的键控与吸收', () => {
  it('同 owner 同键整张替换、同 owner 吸收工具卡；跨 owner 吸收不生效', async () => {
    const fixture = await startRuntimePlugins([
      {
        manifest: manifestOf(OWNER_A, 'keyed-board-a', 'board_a'),
        activate(registrar) {
          registrar.register(
            'tool',
            'board_a',
            boardTool(OWNER_A, 'board_a', ['第一版', '第二版']),
          );
        },
      },
      {
        manifest: manifestOf(OWNER_B, 'keyed-board-b', 'board_b'),
        activate(registrar) {
          registrar.register('tool', 'board_b', boardTool(OWNER_B, 'board_b', ['乙']));
        },
      },
    ]);
    try {
      await withHost(
        async (host) => {
          await provisionModel(host);
          await openWorkspace(host);
          await host.createSession(SESSION_ID, 'w1');
          const seen: AgentEnvelope[] = [];
          await runToIdle(host, seen);

          const rows = surfaceRows(framesOf(seen).reduce(applyFrame, emptyTranscript()).rows);
          const tools = rows.filter((row) => row.kind === 'tool').map((row) => row.callId);
          const cards = rows.filter((row) => row.kind === 'view').map((row) => row.view?.title);

          expect(tools).toEqual(['call-a2', 'call-b']);
          expect(cards).toEqual(['第二版', '第二版', '乙']);
        },
        {
          transport: transport(),
          pluginCatalog: fixture.runtime.catalog,
          pluginContributions: fixture.runtime.registry,
        },
      );
    } finally {
      await fixture.dispose();
    }
  });
});

/**
 * **宿主提问应答通道认撤回信号：发起方不再等时收卡。**
 *
 * 走真 `defaultDriver`：宿主提交入口 → 插件装配 → 循环 → 内置提问工具 → 宿主提问应答通道。
 * 中性的「示例插件甲」只贡献一个运行附件：把内置提问工具的时限调短，并把宿主交给运行附件的
 * 那一个提问通道（与内置提问工具同一个）拿出来，供后两条用例直接以发起方身份调用。
 *
 * 判据落在宿主状态上：待答名单、广播出去的待答名单、迟到应答的返回值、发起方拿到的结局。
 * 收卡必须发生在运行仍在进行时——运行收尾的整体清槽（`dropSession`）也会让名单变空，
 * 所以每条用例都把模型的下一步卡住，在那之前断言。
 */
import { getEventListeners } from 'node:events';

import { describe, expect, it, vi } from 'vitest';

import type { InputRequest, InputResponder, ModelStreamChunk, ModelTransport } from '@topos/core';
import type { PluginRunAttachmentContext } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import type { ToposHost } from '@/host.js';

import { openWorkspace, provisionModel, withHost } from '@test/support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from '@test/synthetic-plugin.js';

const manifest = syntheticPluginManifest({
  id: '@fixture/example-ask',
  key: 'example-ask',
  lifecycles: [{ id: 'example-ask' }],
});
const catalog = syntheticPluginCatalog([manifest]);
const plugin = { id: manifest.id, version: manifest.version, generation: 1 };
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const SESSION = 's-ask';
const REQUEST: InputRequest = { type: 'input', prompt: '示例问题' };

async function waitFor(label: string, ready: () => boolean): Promise<void> {
  const started = Date.now();
  while (!ready()) {
    if (Date.now() - started > 5_000) {
      throw new Error(`等「${label}」超时`);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }
}

/** 运行附件：调短内置提问工具的时限，并交出宿主给运行附件的提问通道。 */
function fixtureRegistry(captured: { input?: InputResponder }) {
  const registry = createPluginContributionRegistry();
  registry.register(plugin, 'run', 'example-ask', {
    materialize: async () => ({}),
    attach: async (context: PluginRunAttachmentContext) => {
      captured.input = context.input;
      return { config: { ...context.config, askTimeoutMs: 20 }, close() {} };
    },
  });
  return registry;
}

/**
 * 模型脚本。`askFirst` 时第一步调内置提问工具；第 `gateAt` 次请求卡在闸上直到 `release()`，
 * 之后一律回一句话收尾。
 */
function scripted(options: { readonly askFirst: boolean; readonly gateAt: number }) {
  const requests: number[] = [];
  let release = (): void => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const transport: ModelTransport = {
    id: 'example-ask',
    async *stream(): AsyncIterable<ModelStreamChunk> {
      requests.push(requests.length + 1);
      const turn = requests.length;
      if (turn === options.gateAt) {
        await gate;
      }
      yield { type: 'message_start', messageId: `m${String(turn)}` };
      if (options.askFirst && turn === 1) {
        yield { type: 'tool_call_start', callId: 'c1', name: 'ask_user' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'c1',
          partialJson: '{"prompt":["示例问题"]}',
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
  return { transport, requests, release: () => release() };
}

interface FrameLike {
  readonly kind?: string;
  readonly id?: string;
  readonly request?: { readonly type?: string };
}

function inputFrameIds(host: ToposHost): string[] {
  const ids: string[] = [];
  const listener = (envelope: Parameters<Parameters<ToposHost['onEnvelope']>[0]>[0]): void => {
    if (envelope.type !== 'frame') {
      return;
    }
    const frame = envelope.frame as FrameLike;
    if (frame.kind === 'request' && frame.request?.type === 'input' && frame.id !== undefined) {
      ids.push(frame.id);
    }
  };
  host.onEnvelope(listener);
  void host.attach(listener, SESSION, 0);
  return ids;
}

function broadcastPendings(broadcast: ReturnType<typeof vi.spyOn>): unknown[] {
  return broadcast.mock.calls.flatMap(([envelope]) => {
    const record = envelope as { type?: string; sessionId?: string; pending?: unknown };
    return record.type === 'status' && record.sessionId === SESSION && 'pending' in record
      ? [record.pending]
      : [];
  });
}

async function start(host: ToposHost): Promise<void> {
  await provisionModel(host);
  await openWorkspace(host);
  await host.createSession(SESSION, 'w1');
}

describe('宿主提问应答通道认撤回信号', () => {
  it('从提交入口：内置提问工具到时限后，卡从待答名单消失并广播，迟到的应答不成功', async () => {
    const model = scripted({ askFirst: true, gateAt: 2 });
    await withHost(
      async (host) => {
        await start(host);
        const frames = inputFrameIds(host);
        const broadcast = vi.spyOn(host, 'broadcast');
        await host.submit(SESSION, '开始', 'workspace-write');
        // 第二次模型请求开始 = 提问工具已经收场；此刻运行仍卡在下一步，尚未收尾清槽。
        await waitFor('提问收场、模型进入下一步', () => model.requests.length === 2);

        expect(frames).toHaveLength(1);
        expect(host.sessions.require(SESSION).phase).not.toBe('idle');
        expect(host.requests.list(SESSION)).toEqual([]);
        expect(broadcastPendings(broadcast)).toContainEqual([]);
        expect(
          host.answerRequest(SESSION, frames[0] ?? '', {
            type: 'input',
            outcome: 'answered',
            value: '迟到',
          }),
        ).toBe(false);

        model.release();
        await waitFor('运行收场', () => host.sessions.require(SESSION).phase === 'idle');
      },
      {
        transport: model.transport,
        pluginCatalog: catalog,
        pluginContributions: fixtureRegistry({}),
      },
    );
  });

  it('发起方的信号中止：该槽从待答名单消失，发起方拿到取消，之后再答不成功', async () => {
    const model = scripted({ askFirst: false, gateAt: 1 });
    const captured: { input?: InputResponder } = {};
    await withHost(
      async (host) => {
        await start(host);
        await host.submit(SESSION, '开始', 'workspace-write');
        await waitFor('运行起跑', () => model.requests.length === 1);
        const controller = new AbortController();
        const broadcast = vi.spyOn(host, 'broadcast');

        const reply = captured.input!(REQUEST, { signal: controller.signal });
        const parked = host.requests.list(SESSION);
        expect(parked).toHaveLength(1);
        controller.abort();

        await expect(reply).resolves.toMatchObject({ outcome: 'cancelled' });
        expect(host.requests.list(SESSION)).toEqual([]);
        expect(broadcastPendings(broadcast)).toContainEqual([]);
        expect(
          host.answerRequest(SESSION, parked[0]?.id ?? '', { type: 'input', outcome: 'answered' }),
        ).toBe(false);

        model.release();
        await waitFor('运行收场', () => host.sessions.require(SESSION).phase === 'idle');
      },
      {
        transport: model.transport,
        pluginCatalog: catalog,
        pluginContributions: fixtureRegistry(captured),
      },
    );
  });

  it('已答的槽上信号中止是空操作：答案不变，不多发一次待答名单', async () => {
    const model = scripted({ askFirst: false, gateAt: 1 });
    const captured: { input?: InputResponder } = {};
    await withHost(
      async (host) => {
        await start(host);
        await host.submit(SESSION, '开始', 'workspace-write');
        await waitFor('运行起跑', () => model.requests.length === 1);
        const controller = new AbortController();

        const reply = captured.input!(REQUEST, { signal: controller.signal });
        const broadcast = vi.spyOn(host, 'broadcast');
        expect(
          host.answerRequest(SESSION, host.requests.list(SESSION)[0]?.id ?? '', {
            type: 'input',
            outcome: 'answered',
            value: '甲',
          }),
        ).toBe(true);
        const pendingsBefore = broadcastPendings(broadcast).length;
        controller.abort();

        await expect(reply).resolves.toMatchObject({ outcome: 'answered', value: '甲' });
        expect(broadcastPendings(broadcast)).toHaveLength(pendingsBefore);

        model.release();
        await waitFor('运行收场', () => host.sessions.require(SESSION).phase === 'idle');
      },
      {
        transport: model.transport,
        pluginCatalog: catalog,
        pluginContributions: fixtureRegistry(captured),
      },
    );
  });

  it('作答后撤卡监听即摘掉：长寿命信号上不累积', async () => {
    const model = scripted({ askFirst: false, gateAt: 1 });
    const captured: { input?: InputResponder } = {};
    await withHost(
      async (host) => {
        await start(host);
        await host.submit(SESSION, '开始', 'workspace-write');
        await waitFor('运行起跑', () => model.requests.length === 1);
        const controller = new AbortController();

        for (const value of ['甲', '乙']) {
          const reply = captured.input!(REQUEST, { signal: controller.signal });
          expect(getEventListeners(controller.signal, 'abort')).toHaveLength(1);
          host.answerRequest(SESSION, host.requests.list(SESSION)[0]?.id ?? '', {
            type: 'input',
            outcome: 'answered',
            value,
          });
          await expect(reply).resolves.toMatchObject({ outcome: 'answered', value });
          expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
        }

        model.release();
        await waitFor('运行收场', () => host.sessions.require(SESSION).phase === 'idle');
      },
      {
        transport: model.transport,
        pluginCatalog: catalog,
        pluginContributions: fixtureRegistry(captured),
      },
    );
  });
});

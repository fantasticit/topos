/**
 * **插话（U08）的宿主一侧。**
 *
 * 守的不变量：
 *  - 自带 agent 在跑时 `session.steer` 收下这一句，它出现在**下一次模型调用**的历史末尾，
 *    帧流里有一条标了插话的用户那一句，状态信封带 `steerable`；
 *  - 不在跑（或这一轮没登记收插话）即 `accepted: false`，什么都不写——调用方据此改走排队；
 *  - 这一轮先收场、插话没来得及取走：改成普通排队项，由收尾照常放行。
 */
import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { steerSession } from '@/run-steer.js';
import {
  drainingDriver,
  framesIn,
  openWorkspace,
  provisionModel,
  queueSink,
  withHost,
} from '@/../test/support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

describe('自带 agent 的插话', () => {
  it('跑着时插的话进下一次模型调用、帧里标插话、状态带 steerable', async () => {
    const requests: TransportRequest[] = [];
    let steered: Promise<{ readonly accepted: boolean }> | undefined;
    let hostRef: Parameters<Parameters<typeof withHost>[0]>[0] | undefined;
    const transport: ModelTransport = {
      id: 'steer-probe',
      async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
        requests.push(request);
        yield { type: 'message_start', messageId: `m${String(requests.length)}` };
        if (requests.length === 1) {
          // 第一步还在出字（并要调工具）时，用户插了一句。
          steered = steerSession(hostRef!, 'steer', '别改 README，只改 docs 目录', 'in-2');
          yield { type: 'tool_call_start', callId: 'c1', name: 'Glob' };
          yield { type: 'tool_call_input_delta', callId: 'c1', partialJson: '{"pattern":"*"}' };
          yield { type: 'tool_call_end', callId: 'c1' };
          yield { type: 'stop', reason: 'tool_use' };
        } else {
          yield { type: 'text_delta', text: '好' };
          yield { type: 'stop', reason: 'end_turn' };
        }
        yield { type: 'usage', usage: USAGE };
      },
    };
    const seen = await withHost(
      async (host) => {
        hostRef = host;
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('steer', 'w1');
        const envelopes: unknown[] = [];
        let started = false;
        let done = (): void => undefined;
        const settled = new Promise<void>((resolve) => {
          done = resolve;
        });
        const listener = (envelope: unknown): void => {
          envelopes.push(envelope);
          const body = envelope as { type?: string; phase?: string };
          if (body.type === 'status' && body.phase === 'running') {
            started = true;
          } else if (body.type === 'status' && body.phase === 'idle' && started) {
            done();
          }
        };
        host.onEnvelope(listener);
        host.attach(listener, 'steer', 0);
        await host.submit('steer', '改文档', 'workspace-write');
        await settled;
        return envelopes;
      },
      { transport },
    );

    expect(await steered).toEqual({ accepted: true });
    expect(requests).toHaveLength(2);
    expect(JSON.stringify(requests[0]!.messages)).not.toContain('只改 docs 目录');
    expect(requests[1]!.messages.slice(-2).map((one) => one.origin.sourceType)).toEqual([
      'tool.result',
      'user.message',
    ]);
    expect(JSON.stringify(requests[1]!.messages.at(-1))).toContain('只改 docs 目录');
    const steerFrames = framesIn(seen).filter((frame) => {
      const event = frame.event as { type?: string; delivery?: string } | undefined;
      return event?.type === 'notice' && event.delivery === 'steer';
    });
    expect(steerFrames).toHaveLength(1);
    const running = seen.find(
      (one) => (one as { type?: string; phase?: string }).phase === 'running',
    ) as { steerable?: boolean };
    expect(running.steerable).toBe(true);
  });

  it('不在跑时不收插话：答 accepted false，队列不动', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('idle', 'w1');
      expect(await steerSession(host, 'idle', '换个方向')).toEqual({ accepted: false });
      expect(host.sessions.queueOf('idle')).toEqual([]);
    });
  });

  it('这一轮登记过收插话但先收场：没取走的插话改成普通排队，收尾照常放行', async () => {
    const draining = drainingDriver();
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('late', 'w1');
        const sink = queueSink(host, 'late');
        void host.submit('late', '第一句', 'workspace-write');
        await waitUntil(() => host.sessions.get('late')?.phase === 'running');
        // 替身 driver 不经装配：照产线次序替它登记自带 agent 收插话。
        const { openSteering } = await import('@/run-steer.js');
        openSteering(host, 'late', {
          kind: 'loop',
          base: { sandboxMode: 'workspace-write' },
          journal: host.journalOf('late', 'run-1'),
        });
        expect(await steerSession(host, 'late', '插一句')).toEqual({ accepted: true });
        expect(sink.at(-1)?.items).toMatchObject([{ text: '插一句', delivery: 'steer' }]);

        draining.finish('late');
        await waitUntil(() => draining.started.length === 2);
        expect(draining.started).toEqual(['第一句', '插一句']);
        // 收场那一刻插话改成了普通排队项（快照里不再标插话）。
        expect(
          sink.some((one) =>
            one.items.some((item) => item.text === '插一句' && !('delivery' in item)),
          ),
        ).toBe(true);
      },
      { driver: draining.driver },
    );
  });
});

async function waitUntil(check: () => boolean): Promise<void> {
  for (let tick = 0; tick < 200; tick += 1) {
    if (check()) {
      return;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('等待超时');
}

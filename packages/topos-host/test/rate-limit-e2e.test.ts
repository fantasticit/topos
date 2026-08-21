/**
 * **闸要真的站在模型请求的路上。**
 *
 * 这一份与另外两份的分工：`rate-limit-wire.test.ts` 管「谁和谁共用同一份额度」，
 * `rate-limit-driver.test.ts` 管「装配函数算得对不对」，而**这一份管 Wire**——
 * `defaultDriver` 里那一行展开有没有真的写下去。
 *
 * 为什么非要单立一份：变异检验实测，把 `agentConfig` 里那行 `...rateLimitConfigOf(...)`
 * 整行删掉，本包 378 条用例**全绿**。造对了闸却没挂上去，与压根没有闸在线上是同一个
 * 症状（照样撞 429），而没有任何一处会说话。这正是本仓那条「Wire 未完成不算完成」
 * 反复咬到的地方。
 *
 * 判据落在 `acquire` 上，而不是 `agentConfig` 里有没有那个键：键在、但 core 那侧
 * 没把它接进 `ModelClient` 的话，键的断言照样绿。取到额度位才说明这条路是通的。
 */
import { describe, expect, it, vi } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { ToposHost } from '@/host.js';

import { openWorkspace, withHost } from './support.js';

/** 被取过几次额度位。模块级：`vi.mock` 的工厂提不到外层的 `let`。 */
const acquired = { count: 0 };

vi.mock('@/rate-limit-registry.js', () => ({
  rateLimiterFor: (profile: { rpmLimit?: number }) =>
    profile.rpmLimit === undefined
      ? undefined
      : {
          acquire: async () => {
            acquired.count += 1;
            return 0;
          },
        },
  resetRateLimiters: () => undefined,
}));

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

const PROFILE = {
  id: 'p1',
  displayName: 'local',
  baseUrl: 'http://127.0.0.1:9',
  model: 'demo',
  fillUsage: [] as readonly string[],
};

/** 一个不联网的端点：说一句话就收工。 */
function quietTransport(): ModelTransport {
  return {
    id: 'quiet',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 起一次真运行（走 `defaultDriver`），返回这一次取了几个额度位。 */
async function driveOnce(rpmLimit: number | undefined): Promise<number> {
  acquired.count = 0;
  await withHost(
    async (host: ToposHost) => {
      await host.upsertModel(
        rpmLimit === undefined ? PROFILE : { ...PROFILE, rpmLimit },
        'secret-key',
      );
      await host.selectModel('p1');
      await openWorkspace(host);
      await host.createSession('s-rpm', 'w1');
      // 建会话本身就发一条 `idle`：不先等到 `running`，这里会在运行开始之前就返回，
      // 随后 `withHost` 拆掉作用域，运行撞 `CONTEXT_DISPOSED`。
      let started = false;
      let done = (): void => undefined;
      const settled = new Promise<void>((resolve) => {
        done = resolve;
      });
      host.onEnvelope((envelope: unknown) => {
        const status = envelope as { type?: string; phase?: string };
        if (status.type !== 'status') {
          return;
        }
        if (status.phase === 'running') {
          started = true;
        } else if (status.phase === 'idle' && started) {
          done();
        }
      });
      await host.submit('s-rpm', '干点活', 'workspace-write');
      await settled;
    },
    { transport: quietTransport(), env: {} },
  );
  return acquired.count;
}

describe('限流器接到了真运行上', () => {
  it('档案里填了额度，模型请求发出前先过闸', async () => {
    expect(await driveOnce(15)).toBeGreaterThan(0);
  });

  it('没填就一次都不过闸——不配即维持从前的行为，一字不差', async () => {
    expect(await driveOnce(undefined)).toBe(0);
  });
});

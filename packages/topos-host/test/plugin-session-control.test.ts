/**
 * 会话控制端口的宿主一半（U19）：**除 `adopt` 外，每个方法只对调用方自己持有的会话生效**。
 *
 * - `adopt` 只接管这台宿主上、闲着、没人认领、归属不是别人的会话，接管过的再接一次是空操作；
 * - 收回认领（`start` 失败 / `settled` / 被别的插件认领）时停着的提问一并撤掉；
 * - 停止信号先撤提问、再通知认领者，退订之后不再通知；
 * - 认领者发布的队列快照覆盖平台那一份，撤回即落回平台。
 */
import { describe, expect, it, vi } from 'vitest';

import type { ToposHost } from '@/host.js';
import {
  PluginSessionNotOwnedError,
  PluginSessionUnavailableError,
  createPluginSessionControl,
  publishedQueueOf,
  recordSessionClaim,
  releaseSessionClaim,
  rememberSessionHolder,
  sessionClaimantOf,
} from '@/plugin-session-control.js';

import { openWorkspace, withHost } from './support.js';

const MINE = { id: '@fixture/mine', version: '1.0.0', generation: 1 };
const OTHER = { id: '@fixture/other', version: '1.0.0', generation: 1 };
const SESSION = { sessionId: 's1', workspaceId: 'w1' };
const QUESTION = { type: 'input' as const, prompt: '继续吗' };

async function prepared(host: ToposHost) {
  await openWorkspace(host);
  await host.createSession('s1', 'w1');
  vi.spyOn(host, 'emitFrame').mockImplementation(() => undefined);
  return createPluginSessionControl(host, MINE);
}

describe('adopt：只接管闲着、无人认领、归属不是别人的会话', () => {
  it('接管成功后只归调用方，再接一次是空操作', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);
      const other = createPluginSessionControl(host, OTHER);

      mine.adopt(SESSION);
      mine.adopt(SESSION);

      expect(mine.owns(SESSION)).toBe(true);
      expect(other.owns(SESSION)).toBe(false);
      expect(sessionClaimantOf(host, 's1')).toBe(MINE.id);
      expect(() => other.adopt(SESSION)).toThrow(PluginSessionNotOwnedError);
      expect(() => other.setPhase(SESSION, 'running')).toThrow(PluginSessionNotOwnedError);
    });
  });

  it('会话不在这台宿主上（或工作区对不上）时拒绝', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);

      for (const session of [
        { sessionId: 'missing', workspaceId: 'w1' },
        { sessionId: 's1', workspaceId: 'w2' },
      ]) {
        expect(() => mine.adopt(session)).toThrow(PluginSessionUnavailableError);
      }
      expect(sessionClaimantOf(host, 's1')).toBeUndefined();
    });
  });

  it('归属已知是别的插件、或平台正忙时拒绝', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);

      rememberSessionHolder(host, 's1', OTHER.id);
      expect(() => mine.adopt(SESSION)).toThrow(PluginSessionNotOwnedError);

      rememberSessionHolder(host, 's1', MINE.id);
      host.sessions.setPhase('s1', 'running');
      expect(() => mine.adopt(SESSION)).toThrow(
        expect.objectContaining({ code: 'PLUGIN_SESSION_UNAVAILABLE' }),
      );

      host.sessions.setPhase('s1', 'error');
      mine.adopt(SESSION);
      expect(mine.owns(SESSION)).toBe(true);
    });
  });
});

describe('收回认领', () => {
  it('start 当场失败：平台收回认领，停着的提问被撤掉', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);
      mine.adopt(SESSION);

      const answer = mine.ask(SESSION, QUESTION);
      releaseSessionClaim(host, 's1');
      releaseSessionClaim(host, 's1');

      await expect(answer).resolves.toMatchObject({ outcome: 'cancelled' });
      expect(mine.owns(SESSION)).toBe(false);
    });
  });

  it('被别的插件认领时，前一位的提问撤掉、认领易主；同一位再认领是空操作', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);
      recordSessionClaim(host, 's1', MINE.id);
      const answer = mine.ask(SESSION, QUESTION);

      recordSessionClaim(host, 's1', OTHER.id);
      recordSessionClaim(host, 's1', OTHER.id);

      await expect(answer).resolves.toMatchObject({ outcome: 'cancelled' });
      expect(sessionClaimantOf(host, 's1')).toBe(OTHER.id);
    });
  });

  it('settled 交还会话，撤掉发布过的队列', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);
      mine.adopt(SESSION);
      mine.publishQueue(SESSION, [{ id: 'q1', text: '下一句', at: 1 }]);
      expect(publishedQueueOf(host, 's1')).toEqual([{ id: 'q1', text: '下一句', at: 1 }]);

      mine.settled(SESSION);

      expect(mine.owns(SESSION)).toBe(false);
      expect(publishedQueueOf(host, 's1')).toBeUndefined();
      expect(() => mine.settled(SESSION)).toThrow(PluginSessionNotOwnedError);
    });
  });
});

describe('认领者撤回提问', () => {
  it('signal 中止：以取消结算，卡片收掉，迟到的作答回 false；已中止的不出卡', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);
      mine.adopt(SESSION);
      const controller = new AbortController();

      const answer = mine.ask(SESSION, QUESTION, { signal: controller.signal });
      await vi.waitFor(() => expect(host.requests.list('s1')).toHaveLength(1));
      const [slot] = host.requests.list('s1');
      controller.abort();

      await expect(answer).resolves.toMatchObject({ outcome: 'cancelled' });
      expect(host.requests.list('s1')).toEqual([]);
      expect(host.answerRequest('s1', slot!.id, { type: 'input', outcome: 'answered' })).toBe(
        false,
      );

      await expect(
        mine.ask(SESSION, QUESTION, { signal: controller.signal }),
      ).resolves.toMatchObject({ outcome: 'cancelled' });
      expect(host.requests.list('s1')).toEqual([]);
    });
  });
});

describe('停止信号', () => {
  it('先撤提问再通知认领者；退订之后不再通知', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);
      mine.adopt(SESSION);
      const order: string[] = [];
      const answer = mine.ask(SESSION, QUESTION).then((reply) => {
        order.push(`answer:${reply.outcome}`);
      });
      const kept = vi.fn((reason: string) => order.push(`stop:${reason}`));
      const dropped = vi.fn();
      mine.onStop(SESSION, kept);
      const unsubscribe = mine.onStop(SESSION, dropped);
      unsubscribe();

      host.sessions.interrupt('s1', '用户停止');
      await answer;

      expect(kept).toHaveBeenCalledWith('用户停止');
      expect(dropped).not.toHaveBeenCalled();
      expect(order).toEqual(['stop:用户停止', 'answer:cancelled']);
    });
  });
});

describe('队列快照', () => {
  it('认领者发布的覆盖平台那一份，撤回即落回平台', async () => {
    await withHost(async (host) => {
      const mine = await prepared(host);
      mine.adopt(SESSION);

      mine.publishQueue(SESSION, [{ id: 'q1', text: '下一句', at: 1 }]);
      expect(publishedQueueOf(host, 's1')).toEqual([{ id: 'q1', text: '下一句', at: 1 }]);

      mine.publishQueue(SESSION, undefined);
      expect(publishedQueueOf(host, 's1')).toBeUndefined();
    });
  });
});

import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { acquireLock, readLock } from '@/session-lock.js';
import { createServerJournal } from '@topos/core/protocol';

import { framesIn, holdDriver, openWorkspace, provisionModel, withHost } from './support.js';

describe('会话锁', () => {
  it('同一 sessionId 第二写者失败，且锁记录可被另一进程读到占有者', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const first = await host.createSession('s-lock', 'w1');
      const recorded = await readLock(host.process.docs, first.sessionId);
      expect(recorded).toEqual(
        expect.objectContaining({ sessionId: 's-lock', owner: 'desktop-host', pid: host.pid }),
      );
      await expect(acquireLock(host.process.docs, 's-lock', host.pid + 1)).rejects.toMatchObject({
        code: 'SESSION_LOCKED',
      });
    });
  });

  it('不同会话互不阻塞', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('s1', 'w1');
      await host.createSession('s2', 'w1');
      expect(
        host.sessions
          .list()
          .map((session) => session.sessionId)
          .sort(),
      ).toEqual(['s1', 's2']);
    });
  });
});

describe('多会话并行与信封', () => {
  it('两会话并行提交，事件不混入对方会话日志', async () => {
    const held = holdDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('a', 'w1');
        await host.createSession('b', 'w1');
        const received: Array<{ sessionId: string; seq?: number | undefined }> = [];
        const listener = (envelope: {
          type: string;
          sessionId?: string | undefined;
          frame?: { seq?: number | undefined } | undefined;
        }): void => {
          if (envelope.type === 'frame') {
            received.push({
              sessionId: envelope.sessionId ?? '',
              ...(envelope.frame?.seq === undefined ? {} : { seq: envelope.frame.seq }),
            });
          }
        };
        host.onEnvelope(listener as never);
        void host.submit('a', 'hello-a', 'read-only');
        void host.submit('b', 'hello-b', 'read-only');
        await waitUntil(() => held.started.length === 2);
        const journalA = host.journalOf('a', 'run-a');
        const journalB = host.journalOf('b', 'run-b');
        host.attach(listener as never, 'a');
        host.attach(listener as never, 'b');
        host.emitFrame('a', journalA.event({ type: 'run.started', runId: 'run-a' }));
        host.emitFrame('b', journalB.event({ type: 'run.started', runId: 'run-b' }));
        const aFrames = received.filter((row) => row.sessionId === 'a');
        const bFrames = received.filter((row) => row.sessionId === 'b');
        expect([aFrames.length > 0, bFrames.length > 0, held.started.sort()]).toEqual([
          true,
          true,
          ['a', 'b'],
        ]);
        held.finish('a');
        held.finish('b');
      },
      { driver: held.driver },
    );
  });

  it('同一会话第二句不叠跑', async () => {
    const held = holdDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        const first = host.submit('s1', 'one', 'read-only');
        await waitUntil(() => held.started.length === 1);
        const second = await host.submit('s1', 'two', 'read-only');
        /*
         * 队列里存的是**整份提交**（`QueuedInput`），不再只是那句话：放行它的可能是
         * 宿主（预算腾出来时），而那一侧手上没有"上一轮"可以照抄档位与档案。
         */
        expect([held.started, second.phase, host.sessions.require('s1').inputQueue]).toEqual([
          ['s1'],
          'running',
          [
            {
              /*
               * 身份与时刻由宿主生成，值写不死；用类型断言而不是把这两格从期望里删掉
               * ——**整份相等**正是这条用例的力度，少写一格就等于放任将来某个字段悄悄
               * 不进队列。
               */
              id: expect.any(String) as unknown as string,
              at: expect.any(Number) as unknown as number,
              text: 'two',
              sandboxMode: 'read-only',
              modelProfileId: 'p1',
              preapproval: undefined,
              thinkingSnapshot: {
                remoteModelId: 'demo',
                baseUrl: 'http://127.0.0.1:9',
                request: null,
              },
            },
          ],
        ]);
        held.finish('s1');
        await first;
      },
      { driver: held.driver },
    );
  });

  it('detach 后 run 仍继续；archive 先中止再放锁', async () => {
    const held = holdDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('live', 'w1');
        void host.submit('live', 'go', 'read-only');
        await waitUntil(() => held.started.length === 1);
        const listener = (): void => undefined;
        host.attach(listener, 'live');
        host.detach(listener, 'live');
        expect(host.sessions.require('live').phase).toBe('running');
        await host.archiveSession('live');
        expect(host.sessions.get('live')).toBeUndefined();
      },
      { driver: held.driver },
    );
  });

  it('resume{fromSeq} 只补差量，重复 seq 不产出第二次呈现事件', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('s', 'w1');
      const journal = createServerJournal({ runId: 'r1', now: () => 1 });
      const first = journal.event({ type: 'run.started', runId: 'r1' });
      const second = journal.event({ type: 'notice', level: 'info', code: 'x', message: 'n' });
      host.emitFrame('s', first);
      host.emitFrame('s', second);
      host.emitFrame('s', first);
      // 走 `framesIn`：这条问的是**补了哪几号帧**，与它装在几条信封里无关
      // （装帧的信封有 `frame` 与 `frames` 两档）。
      const seen: unknown[] = [];
      host.attach(((envelope: unknown) => seen.push(envelope)) as never, 's', first.seq);
      expect(framesIn(seen).map((frame) => frame.seq)).toEqual([second.seq]);
      const resumed = journal.resume(first.seq);
      expect(resumed.ok && resumed.frames.map((frame) => frame.seq)).toEqual([second.seq]);
    });
  });

  it('session.interrupt 中止进行中的 run', async () => {
    const held = holdDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        void host.submit('s1', 'go', 'read-only');
        await waitUntil(() => held.started.length === 1);
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'session.interrupt',
          params: { sessionId: 's1' },
        });
        await waitUntil(() => host.sessions.require('s1').phase === 'idle');
        expect('result' in reply).toBe(true);
      },
      { driver: held.driver },
    );
  });

  it('read-only 提交只使用输入的 sandboxMode，不读环境变量放行', async () => {
    const previous = process.env.TOPOS_SANDBOX;
    process.env.TOPOS_SANDBOX = 'workspace-write';
    const seen: string[] = [];
    try {
      await withHost(
        async (host) => {
          await provisionModel(host);
          await openWorkspace(host);
          await host.createSession('s1', 'w1');
          await host.submit('s1', 'hello', 'read-only');
          expect(seen).toEqual(['read-only']);
        },
        {
          driver: async (_host, submit) => {
            seen.push(submit.sandboxMode);
          },
        },
      );
    } finally {
      if (previous === undefined) {
        delete process.env.TOPOS_SANDBOX;
      } else {
        process.env.TOPOS_SANDBOX = previous;
      }
    }
  });
});

async function waitUntil(predicate: () => boolean): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > 5_000) {
      throw new Error('等待条件超时');
    }
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
}

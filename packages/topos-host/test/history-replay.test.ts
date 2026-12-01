/**
 * **点开一个历史会话，得看见它当初的内容。**
 *
 * ## 根因
 *
 * `attach` 只发内存里的帧（`framesAfter` / `journal.resume`）。而会话表是纯内存的，
 * 进程一重启就空了——昨天那个会话在盘上有完整日志，在内存里一帧都没有。
 * 于是 attach 走完全程什么都没发，界面上是**一片空白**：会话列表里明明列着它。
 *
 * ## 为什么是投影不是回放
 *
 * 会话日志里没有协议帧，只有会话事实。这里做的是一次**投影**（与 `topos replay`
 * 同一套 `replayEvents`），所以它不敢报原运行的结局——那条事实日志里根本没有。
 *
 * ## 两条边界
 *
 *  1. 跨进程续写时只回放接管前的日志前缀，本进程的内存帧作为后缀另行补齐；
 *  2. 回放只发给**发起 attach 的那个监听器**，不广播、不记进已发序号表——
 *     它不是一次新的运行，别人不该收到。
 */
import { createHash } from 'node:crypto';

import { openSessionLog } from '@topos/core';
import {
  MATERIALIZATION_RECOVERED_NOTICE_CODE,
  MATERIALIZATION_RECOVERY_FAILED_NOTICE_CODE,
  TOOL_PRESENTATION_PENDING_TYPE,
  TOOL_PRESENTATION_RECEIPT_TYPE,
} from '@topos/core/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ToposHost } from '@/host.js';
import { startListening } from '@/listen.js';
import { userTurnFrame } from '@/session-frames.js';
import { mintToken } from '@/token.js';
import type { AgentEnvelope } from '@/types.js';

import { openWorkspace, tempHome, withHost } from './support.js';

type Host = Parameters<Parameters<typeof withHost>[0]>[0];

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, nested]) => nested !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => [key, canonical(nested)]),
  );
}

function fixtureDigest(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex');
}

/** 往盘上造一个"上次留下的"会话。 */
async function seedHistory(host: Host, sessionId: string, runId?: string): Promise<void> {
  const workspace = await host.workspaceOf('w1');
  const log = openSessionLog({ store: workspace.events, sessionId });
  await log.append([
    { type: 'session.started', sessionId },
    ...(runId === undefined ? [] : [{ type: 'run.model', runId, at: 1_700_000_000_000 }]),
    { type: 'user.message', text: '昨天说的那件事', at: 1_700_000_000_000 },
    { type: 'assistant.message', text: '我记得，接着说' },
  ] as never);
}

async function seedPendingHistory(host: Host, sessionId: string): Promise<void> {
  const workspace = await host.workspaceOf('w1');
  const message = {
    type: 'assistant.message' as const,
    toolCalls: [{ callId: 'call-restart', name: 'opaque-plugin-tool' }],
  };
  const uiPresentation = { title: '插件操作', tone: 'indigo' as const, icon: 'plug' };
  const owner = '@topos/plugin-example';
  await workspace.events.append(sessionId, [
    message,
    {
      type: 'extension',
      extType: TOOL_PRESENTATION_PENDING_TYPE,
      payload: {
        type: TOOL_PRESENTATION_PENDING_TYPE,
        targetDigest: fixtureDigest(message),
        calls: [
          {
            callId: 'call-restart',
            toolName: 'opaque-plugin-tool',
            owner,
            uiPresentation,
            descriptorDigest: fixtureDigest({
              owner,
              toolName: 'opaque-plugin-tool',
              uiPresentation,
            }),
          },
        ],
      },
    },
  ]);
}

/** 把收到的信封里所有文本抠出来拼一起，断言只看内容不看结构。 */
function textOf(seen: readonly unknown[]): string {
  return seen.map((envelope) => JSON.stringify(envelope)).join('');
}

describe('attach 一个历史会话', () => {
  it('把会话日志投影成帧发过去——不然界面上是一片空白', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await seedHistory(host, 'old');

      const seen: unknown[] = [];
      host.attach((envelope) => seen.push(envelope), 'old', 0);
      await host.replayHistory((envelope) => seen.push(envelope), 'old');

      const text = textOf(seen);
      expect(text).toContain('昨天说的那件事');
      expect(text).toContain('我记得，接着说');
      expect(text).toContain('"at":1700000000000');
    });
  });

  it('内存里正跑着的会话不回放——补一份历史进去内容会翻倍', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await seedHistory(host, 'live');
      await host.createSession('live', 'w1');
      host.journalOf('live', 'run-1');
      host.emitFrame('live', {
        seq: 1,
        kind: 'event',
        event: { type: 'message.delta', channel: 'answer', text: '正在说' },
      } as never);

      const seen: unknown[] = [];
      await host.replayHistory((envelope) => seen.push(envelope), 'live');

      expect(textOf(seen)).not.toContain('昨天说的那件事');
    });
  });

  it('只发给发起 attach 的那个监听器——它不是一次新的运行', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await seedHistory(host, 'old2');

      const other: unknown[] = [];
      const stop = host.onEnvelope((envelope) => other.push(envelope));
      host.attach((envelope) => other.push(envelope), 'old2', 0);
      await host.replayHistory(() => undefined, 'old2');
      stop();

      expect(textOf(other)).not.toContain('昨天说的那件事');
    });
  });

  /**
   * **整条历史是一条信封，不是几百条。**
   *
   * 逐帧发的后果不在网络上，在客户端那一侧：每一帧各触发一次状态更新、各重画一次
   * 界面，于是用户重开应用时看到的是一段**被重演的历史**——任务列表在刷新、对话
   * 一行一行长出来、当初那次 `ask_user` 的卡片闪一下又收起来。实测一个装了十一条
   * 会话的工作区，开场推来两千零六十五条。
   *
   * 判据落在"发了几条信封"上：帧还是那些帧、顺序一个字不改，变的只是**投递的粒度**。
   */
  it('整条历史合成一条信封——逐帧发等于让客户端把历史重演一遍', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await seedHistory(host, 'batched');

      const seen: unknown[] = [];
      await host.replayHistory((envelope) => seen.push(envelope), 'batched');

      expect(seen).toHaveLength(1);
      const only = seen[0] as { type: string; frames: readonly unknown[]; replay?: boolean };
      expect(only.type).toBe('frames');
      expect(only.replay).toBe(true);
      // 一条只有三件事的会话也投影出好几帧；关键是它们装在同一条信封里。
      expect(only.frames.length).toBeGreaterThan(1);
      expect(textOf(seen)).toContain('昨天说的那件事');
    });
  });

  it('盘上没有这个会话时安安静静地不发——它不是错误', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);

      const seen: unknown[] = [];
      await expect(
        host.replayHistory((envelope) => seen.push(envelope), '从来没存在过'),
      ).resolves.toBeUndefined();
      expect(seen).toHaveLength(0);
    });
  });
});

/**
 * **接线**：上面那些只证明 `replayHistory` 自己是对的。它得真的被 attach 那一路调到，
 * 否则就是一个"有实现、有用例、零调用者"的方法——本仓库出过这种事。
 */
describe('agent 通道收到 attach', () => {
  const listeners: { close(): Promise<void> }[] = [];

  afterEach(async () => {
    await Promise.all(listeners.splice(0).map((one) => one.close().catch(() => undefined)));
  });

  it('顺带把历史投影发过去——这才是用户点开会话时真正走的那条路', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {} });
    const token = mintToken();
    const listening = await startListening({ host, token });
    listeners.push(listening);
    await openWorkspace(host);
    await seedHistory(host, 'old3', 'original-run');

    const text = await new Promise<string>((resolve, reject) => {
      const chunks: string[] = [];
      const ws = new WebSocket(`${listening.agentUrl}?token=${token}`);
      const timer = setTimeout(() => {
        // 收不到就是接线断了：`replayHistory` 单测全绿也照样一片空白。
        resolve(chunks.join(''));
      }, 2_000);
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('agent ws'));
      });
      ws.addEventListener('open', () => {
        ws.send(JSON.stringify({ type: 'attach', sessionId: 'old3' }));
      });
      ws.addEventListener('message', (event) => {
        chunks.push(String(event.data));
        if (chunks.join('').includes('昨天说的那件事')) {
          clearTimeout(timer);
          ws.close();
          resolve(chunks.join(''));
        }
      });
    });

    host.dispose();
    expect(text).toContain('昨天说的那件事');
    expect(text).toContain('"runId":"original-run"');
    expect(text).toContain('"runId":"replay-old3"');
  });

  it('跨进程续写的会话先发旧日志、再发本进程帧', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {} });
    const token = mintToken();
    const listening = await startListening({ host, token });
    listeners.push(listening);
    await openWorkspace(host);
    await seedHistory(host, 'continued-wire');
    host.sessions.create('continued-wire', 'w1');
    host.sessions.setHistoryBoundary('continued-wire', 3);
    host.emitFrame('continued-wire', userTurnFrame('今天接着说', 1_700_000_100_000));

    const text = await new Promise<string>((resolve, reject) => {
      const chunks: string[] = [];
      const ws = new WebSocket(`${listening.agentUrl}?token=${token}`);
      const timer = setTimeout(() => resolve(chunks.join('')), 2_000);
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('agent ws'));
      });
      ws.addEventListener('open', () => {
        ws.send(JSON.stringify({ type: 'attach', sessionId: 'continued-wire' }));
      });
      ws.addEventListener('message', (event) => {
        chunks.push(String(event.data));
        const joined = chunks.join('');
        if (joined.includes('昨天说的那件事') && joined.includes('今天接着说')) {
          clearTimeout(timer);
          ws.close();
          resolve(joined);
        }
      });
    });

    host.dispose();
    expect(text.indexOf('昨天说的那件事')).toBeLessThan(text.indexOf('今天接着说'));
  });
});

describe('历史会话展示物化的启动恢复', () => {
  it('Host 重启后先回放 pending，再由 attach 后台恢复并发 recovered', async () => {
    const home = await tempHome();
    const first = new ToposHost({ home, homedir: home, env: {} });
    await first.createWorkspace('w1', 'w1');
    await seedPendingHistory(first, 'pending-restart');
    first.dispose();

    const second = new ToposHost({ home, homedir: home, env: {} });
    second.selectWorkspace('w1');
    const seen: AgentEnvelope[] = [];
    let reportRecovered!: () => void;
    const recovered = new Promise<void>((resolve) => {
      reportRecovered = resolve;
    });
    const listener = (envelope: AgentEnvelope): void => {
      seen.push(envelope);
      if (JSON.stringify(envelope).includes(MATERIALIZATION_RECOVERED_NOTICE_CODE)) {
        reportRecovered();
      }
    };
    const stop = second.onEnvelope(listener);
    try {
      await second.replayHistory(listener, 'pending-restart');
      void second.attach(listener, 'pending-restart');
      await recovered;

      const serialized = seen.map((envelope) => JSON.stringify(envelope));
      const pendingAt = serialized.findIndex((value) =>
        value.includes('topos.replay.materialization-pending'),
      );
      const recoveredAt = serialized.findIndex((value) =>
        value.includes(MATERIALIZATION_RECOVERED_NOTICE_CODE),
      );
      expect(pendingAt).toBeGreaterThanOrEqual(0);
      expect(recoveredAt).toBeGreaterThan(pendingAt);
      const workspace = await second.workspaceOf('w1');
      await expect(
        openSessionLog({ store: workspace.events, sessionId: 'pending-restart' }).append([
          { type: 'user.message', text: '恢复后可以继续' },
        ]),
      ).resolves.toMatchObject({ from: 5, to: 5 });
    } finally {
      stop();
      second.dispose();
    }
  });

  it('两个监听器错开 attach 时，后来的监听器仍收到磁盘完成态与完整投影', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await seedPendingHistory(host, 'pending-two-listeners');
      const firstSeen: AgentEnvelope[] = [];
      const secondSeen: AgentEnvelope[] = [];
      let reportFirstRecovered!: () => void;
      const firstRecovered = new Promise<void>((resolve) => {
        reportFirstRecovered = resolve;
      });
      const first = (envelope: AgentEnvelope): void => {
        firstSeen.push(envelope);
        if (JSON.stringify(envelope).includes(MATERIALIZATION_RECOVERED_NOTICE_CODE)) {
          reportFirstRecovered();
        }
      };
      const second = (envelope: AgentEnvelope): void => {
        secondSeen.push(envelope);
      };
      const stopFirst = host.onEnvelope(first);
      const stopSecond = host.onEnvelope(second);
      try {
        await host.replayHistory(second, 'pending-two-listeners');
        expect(textOf(secondSeen)).toContain('topos.replay.materialization-pending');

        void host.attach(first, 'pending-two-listeners');
        await firstRecovered;
        expect(textOf(secondSeen)).not.toContain(MATERIALIZATION_RECOVERED_NOTICE_CODE);

        await host.attach(second, 'pending-two-listeners');
        await expect
          .poll(() => textOf(secondSeen))
          .toContain(MATERIALIZATION_RECOVERED_NOTICE_CODE);
        const serialized = secondSeen.map((envelope) => JSON.stringify(envelope));
        const receiptAt = serialized.findIndex((value) =>
          value.includes(TOOL_PRESENTATION_RECEIPT_TYPE),
        );
        const recoveredAt = serialized.findIndex((value) =>
          value.includes(MATERIALIZATION_RECOVERED_NOTICE_CODE),
        );
        expect(receiptAt).toBeGreaterThanOrEqual(0);
        expect(recoveredAt).toBeGreaterThan(receiptAt);
        expect(textOf(secondSeen)).toContain('插件操作');
        expect(
          firstSeen.filter((envelope) =>
            JSON.stringify(envelope).includes(TOOL_PRESENTATION_RECEIPT_TYPE),
          ),
        ).toHaveLength(1);
        expect(
          secondSeen.filter((envelope) =>
            JSON.stringify(envelope).includes(TOOL_PRESENTATION_RECEIPT_TYPE),
          ),
        ).toHaveLength(1);
      } finally {
        stopFirst();
        stopSecond();
      }
    });
  });

  it('正常 completed 历史在 replay 后 attach 不再被定向重投', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await seedPendingHistory(host, 'already-completed');
      const first = (): void => undefined;
      const stopFirst = host.onEnvelope(first);
      await host.replayHistory(first, 'already-completed');
      await host.attach(first, 'already-completed');
      stopFirst();

      const seen: AgentEnvelope[] = [];
      const listener = (envelope: AgentEnvelope): void => {
        seen.push(envelope);
      };
      const stop = host.onEnvelope(listener);
      try {
        await host.replayHistory(listener, 'already-completed');
        const replayCount = seen.length;
        await host.attach(listener, 'already-completed');

        // 历史帧不能重投；新增的同步就绪收尾是唯一允许多出的信封。
        const ready = {
          type: 'status',
          sessionId: 'already-completed',
          phase: 'idle',
          statusRevision: 0,
          pending: [],
        };
        expect(seen.slice(replayCount)).toEqual([ready]);
        expect(textOf(seen)).toContain(TOOL_PRESENTATION_RECEIPT_TYPE);
        expect(textOf(seen)).not.toContain('materialization-already-completed-');
        const beforeReattach = seen.length;
        await host.attach(listener, 'already-completed');
        expect(seen.slice(beforeReattach)).toEqual([ready]);
      } finally {
        stop();
      }
    });
  });

  it('attach 后立刻 detach 会原子取消握手，恢复完成也不再向该 listener 发信封', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await seedPendingHistory(host, 'detach-during-ack');
      const seen: AgentEnvelope[] = [];
      const listener = (envelope: AgentEnvelope): void => {
        seen.push(envelope);
      };
      const stop = host.onEnvelope(listener);
      await host.replayHistory(listener, 'detach-during-ack');
      const beforeAttach = seen.length;
      const recovering = (): void => undefined;
      const stopRecovering = host.onEnvelope(recovering);
      await host.attach(recovering, 'detach-during-ack');
      stopRecovering();
      const originalWorkspaceOf = host.workspaceOf.bind(host);
      let reportEntered!: () => void;
      const entered = new Promise<void>((resolve) => {
        reportEntered = resolve;
      });
      let releaseWorkspace!: () => void;
      const released = new Promise<void>((resolve) => {
        releaseWorkspace = resolve;
      });
      host.workspaceOf = async (workspaceId): ReturnType<ToposHost['workspaceOf']> => {
        reportEntered();
        await released;
        return originalWorkspaceOf(workspaceId);
      };
      try {
        const attached = host.attach(listener, 'detach-during-ack');
        await entered;
        // status 在 attach 同步阶段交付，不能把 detach 前的合法收尾算成取消后投递。
        expect(seen.slice(beforeAttach)).toEqual([
          {
            type: 'status',
            sessionId: 'detach-during-ack',
            phase: 'idle',
            statusRevision: 0,
            pending: [],
          },
        ]);
        const beforeDetach = seen.length;
        host.detach(listener, 'detach-during-ack');
        releaseWorkspace();
        await attached;

        expect(seen).toHaveLength(beforeDetach);
        expect(textOf(seen)).not.toContain(MATERIALIZATION_RECOVERED_NOTICE_CODE);
      } finally {
        host.workspaceOf = originalWorkspaceOf;
        stop();
      }
    });
  });

  it('定向投递抛错不推进 cursor，重复 attach 会补发同一完成批次', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await seedPendingHistory(host, 'target-retry');
      const accepted: AgentEnvelope[] = [];
      let rejectProjection = false;
      const listener = (envelope: AgentEnvelope): void => {
        if (rejectProjection && JSON.stringify(envelope).includes(TOOL_PRESENTATION_RECEIPT_TYPE)) {
          throw new Error('injected target failure');
        }
        accepted.push(envelope);
      };
      const stop = host.onEnvelope(listener);
      await host.replayHistory(listener, 'target-retry');
      const recovering = (): void => undefined;
      const stopRecovering = host.onEnvelope(recovering);
      await host.attach(recovering, 'target-retry');
      stopRecovering();
      const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
      try {
        rejectProjection = true;
        await host.attach(listener, 'target-retry');
        expect(textOf(accepted)).not.toContain(TOOL_PRESENTATION_RECEIPT_TYPE);

        rejectProjection = false;
        await host.attach(listener, 'target-retry');
        expect(
          accepted.filter((envelope) =>
            JSON.stringify(envelope).includes(TOOL_PRESENTATION_RECEIPT_TYPE),
          ),
        ).toHaveLength(1);
        expect(stderr).toHaveBeenCalledTimes(1);
      } finally {
        stderr.mockRestore();
        stop();
      }
    });
  });

  it('completed 历史回放被 listener 拒收时不提交 cursor，恢复后 attach 会补 receipt', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await seedPendingHistory(host, 'replay-rejected');
      const recovering = (): void => undefined;
      const stopRecovering = host.onEnvelope(recovering);
      await host.attach(recovering, 'replay-rejected');
      stopRecovering();

      const accepted: AgentEnvelope[] = [];
      let rejectReplay = true;
      const listener = (envelope: AgentEnvelope): void => {
        if (rejectReplay && envelope.type === 'frames' && envelope.replay === true) {
          throw new Error('injected replay rejection');
        }
        accepted.push(envelope);
      };
      const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
      const stop = host.onEnvelope(listener);
      try {
        await host.replayHistory(listener, 'replay-rejected');
        expect(accepted).toHaveLength(0);

        rejectReplay = false;
        await host.attach(listener, 'replay-rejected');
        expect(
          accepted.filter((envelope) =>
            JSON.stringify(envelope).includes(TOOL_PRESENTATION_RECEIPT_TYPE),
          ),
        ).toHaveLength(1);
        expect(stderr).toHaveBeenCalledTimes(1);
      } finally {
        stderr.mockRestore();
        stop();
      }
    });
  });

  it('恢复广播按每个已 attach listener 的实际投递结果独立推进 cursor', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const goodSeen: AgentEnvelope[] = [];
      const failedSeen: AgentEnvelope[] = [];
      let rejectProjection = false;
      const good = (envelope: AgentEnvelope): void => {
        goodSeen.push(envelope);
      };
      const failed = (envelope: AgentEnvelope): void => {
        if (rejectProjection && JSON.stringify(envelope).includes(TOOL_PRESENTATION_RECEIPT_TYPE)) {
          throw new Error('injected broadcast failure');
        }
        failedSeen.push(envelope);
      };
      const stopGood = host.onEnvelope(good);
      const stopFailed = host.onEnvelope(failed);
      await Promise.all([
        host.attach(good, 'broadcast-per-listener'),
        host.attach(failed, 'broadcast-per-listener'),
      ]);
      await seedPendingHistory(host, 'broadcast-per-listener');
      const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
      const trigger = (): void => undefined;
      const stopTrigger = host.onEnvelope(trigger);
      try {
        rejectProjection = true;
        await host.attach(trigger, 'broadcast-per-listener');
        expect(
          goodSeen.filter((envelope) =>
            JSON.stringify(envelope).includes(TOOL_PRESENTATION_RECEIPT_TYPE),
          ),
        ).toHaveLength(1);
        expect(textOf(failedSeen)).not.toContain(TOOL_PRESENTATION_RECEIPT_TYPE);

        const goodCount = goodSeen.length;
        await host.attach(good, 'broadcast-per-listener');
        // 成功接收的恢复批次不能再投；本次 attach 只允许补一条就绪快照。
        expect(goodSeen.slice(goodCount)).toEqual([
          {
            type: 'status',
            sessionId: 'broadcast-per-listener',
            phase: 'idle',
            statusRevision: 0,
            pending: [],
          },
        ]);
        rejectProjection = false;
        await host.attach(failed, 'broadcast-per-listener');
        expect(textOf(failedSeen)).toContain(TOOL_PRESENTATION_RECEIPT_TYPE);
      } finally {
        stderr.mockRestore();
        stopTrigger();
        stopGood();
        stopFailed();
      }
    });
  });

  it('共享 recovery 的 workspace 失败只打开一次、诊断一次、通知每个 listener 一次', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspaceOf = vi
        .spyOn(host, 'workspaceOf')
        .mockRejectedValue(new Error('injected workspace failure'));
      const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
      const firstSeen: AgentEnvelope[] = [];
      const secondSeen: AgentEnvelope[] = [];
      const first = (envelope: AgentEnvelope): void => {
        firstSeen.push(envelope);
      };
      const second = (envelope: AgentEnvelope): void => {
        secondSeen.push(envelope);
      };
      const stopFirst = host.onEnvelope(first);
      const stopSecond = host.onEnvelope(second);
      try {
        await Promise.all([
          host.attach(first, 'shared-recovery-failure'),
          host.attach(second, 'shared-recovery-failure'),
        ]);

        expect(workspaceOf).toHaveBeenCalledTimes(1);
        expect(stderr).toHaveBeenCalledTimes(1);
        expect(
          firstSeen.filter((envelope) =>
            JSON.stringify(envelope).includes(MATERIALIZATION_RECOVERY_FAILED_NOTICE_CODE),
          ),
        ).toHaveLength(1);
        expect(
          secondSeen.filter((envelope) =>
            JSON.stringify(envelope).includes(MATERIALIZATION_RECOVERY_FAILED_NOTICE_CODE),
          ),
        ).toHaveLength(1);
      } finally {
        workspaceOf.mockRestore();
        stderr.mockRestore();
        stopFirst();
        stopSecond();
      }
    });
  });

  it('Host dispose 会等待并取消在飞握手，关闭后不发虚假冲突诊断', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {} });
    await openWorkspace(host);
    const originalWorkspaceOf = host.workspaceOf.bind(host);
    let reportEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      reportEntered = resolve;
    });
    let releaseWorkspace!: () => void;
    const released = new Promise<void>((resolve) => {
      releaseWorkspace = resolve;
    });
    host.workspaceOf = async (workspaceId): ReturnType<ToposHost['workspaceOf']> => {
      reportEntered();
      await released;
      return originalWorkspaceOf(workspaceId);
    };
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const seen: AgentEnvelope[] = [];
    const listener = (envelope: AgentEnvelope): void => {
      seen.push(envelope);
    };
    host.onEnvelope(listener);
    const attached = host.attach(listener, 'dispose-in-flight');
    await entered;
    const disposed = host.dispose();
    releaseWorkspace();
    await Promise.all([attached, disposed]);

    expect(stderr).not.toHaveBeenCalled();
    expect(textOf(seen)).not.toContain(MATERIALIZATION_RECOVERY_FAILED_NOTICE_CODE);
    stderr.mockRestore();
  });

  it('后台恢复失败时保留 pending，并向已 attach 的客户端发送可诊断事件', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await seedPendingHistory(host, 'pending-failure');
      const workspace = await host.workspaceOf('w1');
      const store = workspace.events as typeof workspace.events & {
        appendIfTail: NonNullable<typeof workspace.events.appendIfTail>;
      };
      const appendIfTail = store.appendIfTail;
      store.appendIfTail = async () => {
        throw new Error('injected recovery failure');
      };
      const seen: AgentEnvelope[] = [];
      let reportFailure!: () => void;
      const failed = new Promise<void>((resolve) => {
        reportFailure = resolve;
      });
      let reportRecovered!: () => void;
      const recovered = new Promise<void>((resolve) => {
        reportRecovered = resolve;
      });
      const listener = (envelope: AgentEnvelope): void => {
        seen.push(envelope);
        if (JSON.stringify(envelope).includes(MATERIALIZATION_RECOVERY_FAILED_NOTICE_CODE)) {
          reportFailure();
        }
        if (JSON.stringify(envelope).includes(MATERIALIZATION_RECOVERED_NOTICE_CODE)) {
          reportRecovered();
        }
      };
      const stop = host.onEnvelope(listener);
      try {
        await host.replayHistory(listener, 'pending-failure');
        void host.attach(listener, 'pending-failure');
        await failed;

        expect(JSON.stringify(seen)).toContain(MATERIALIZATION_RECOVERY_FAILED_NOTICE_CODE);
        expect(JSON.stringify(seen)).not.toContain(MATERIALIZATION_RECOVERED_NOTICE_CODE);
        await expect(
          openSessionLog({ store, sessionId: 'pending-failure' }).append([
            { type: 'user.message', text: '仍不能越过' },
          ]),
        ).rejects.toMatchObject({ code: 'PROJECTION_PENDING' });
        store.appendIfTail = appendIfTail;
        await Promise.resolve();
        void host.attach(listener, 'pending-failure');
        await recovered;
        await expect(
          openSessionLog({ store, sessionId: 'pending-failure' }).append([
            { type: 'user.message', text: '重试后可以继续' },
          ]),
        ).resolves.toMatchObject({ from: 5, to: 5 });
      } finally {
        store.appendIfTail = appendIfTail;
        stop();
      }
    });
  });
});

/**
 * **补发内存帧那条路也得一次交完。**
 *
 * 上面那一档修的是"内存里一帧都没有"时读盘投影的那条路。而 `attach` 还有另一条：
 * 会话正跑着（或本进程里跑过），内存帧表里攒着一批，补给刚连上来的监听器。那一条
 * 从前是逐帧发的。
 *
 * **它不是理论上的**：`useSessionAttach` 永远从第 0 号帧起订，所以只要 sidecar 活着
 * 而 agent 连接换了一条——刷新 webview、socket 抖动重连、壳重启界面而不重启后台
 * 服务——当前这条会话的整份内存帧就照旧一帧一条信封推过来，用户报的「历史一直在
 * 回放」原样回来，只是从整个工作区缩到了一条会话。
 *
 * **这批帧不打回放标记**：它们是本进程里真实发生过的帧，不是投影出来的。粒度变了，
 * 每一帧走的仍是同一个分支。
 */
describe('attach 补发内存里攒着的帧', () => {
  it('一条信封交完，不是一帧一条', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('live2', 'w1');
      host.journalOf('live2', 'run-1');
      for (const seq of [1, 2, 3]) {
        host.emitFrame('live2', {
          seq,
          kind: 'event',
          event: { type: 'message.delta', channel: 'answer', text: `第${String(seq)}段` },
        } as never);
      }

      const seen: unknown[] = [];
      host.attach((envelope) => seen.push(envelope), 'live2', 0);

      const frameEnvelopes = seen.filter(
        (one) =>
          (one as { type: string }).type === 'frames' || (one as { type: string }).type === 'frame',
      );
      expect(frameEnvelopes).toHaveLength(1);
      const only = frameEnvelopes[0] as {
        type: string;
        frames: readonly unknown[];
        replay?: boolean;
      };
      expect(only.type).toBe('frames');
      expect(only.frames).toHaveLength(3);
      // **不打回放标记**：这些帧是真实发生过的，不是投影出来的。
      expect(only.replay).toBeUndefined();
      expect(textOf(seen)).toContain('第2段');
    });
  });

  it('没有帧可补时一条信封都不发——空信封只会让客户端白折一次', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('empty2', 'w1');

      const seen: unknown[] = [];
      host.attach((envelope) => seen.push(envelope), 'empty2', 0);

      expect(seen.filter((one) => (one as { type: string }).type === 'frames')).toHaveLength(0);
    });
  });
});

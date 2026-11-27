/**
 * **一条会话不许被一段永远不落地的派生执行卡死。**
 *
 * 相位不只是给人看的，它还是**门闩**：`submit` 撞上 `running` 就只把消息入队，
 * 而唯一出队的地方是 run driver 的 `finally`。于是「相位卡在 running」等于
 * 「这条会话此后收到的每一句话都石沉大海」——用户看到的是发出去没有任何反应。
 *
 * 上一版为了不让界面在派出去的那段过程还在跑时说「已完成」，把 `idle` 压住了。方向对，
 * 代价没算清：它**可能永远不落地**（运行被中止、宿主重启、收尾那一帧丢了），
 * 而压住的是一个没有兜底的等待。
 *
 * 正确的分法是把两件事拆开：
 *
 *  - **能不能接新消息** —— 父运行结束就能接，这是门闩，不许有悬念；
 *  - **还有没有活儿在跑** —— 插件卡自己会转（活动摘要还是「运行中」就是在跑），
 *    那是界面的事，不该拿相位去表达。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost, type RunDriver } from '@/host.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-stranded-'));
  dirs.push(made);
  return made;
}

/**
 * 记下 driver 被派了哪几句话——"真的跑起来了吗"只有这里答得出。
 *
 * `spawnOnFirstRun` 让第一次运行**在运行期间**发出一张还在跑的插件卡，那才是真实时序：
 * 派出发生在 `running` 与 `idle` 之间。放到运行之外去发，压根碰不到那条压制。
 */
function recordingDriver(spawnOnFirstRun = false): { driver: RunDriver; started: string[] } {
  const started: string[] = [];
  return {
    started,
    driver: async (host, submit) => {
      const first = started.length === 0;
      started.push(submit.text);
      host.emitStatus(submit.sessionId, 'running');
      if (first && spawnOnFirstRun) {
        host.emitFrame(submit.sessionId, runningCardFrame(1));
      }
      host.emitStatus(submit.sessionId, 'idle');
    },
  };
}

/** 一张中性合成插件发出的、还在跑的键控卡（活动摘要 `running`）。 */
function runningCardFrame(seq: number) {
  const type = 'plugin.p_Zml4dHVyZQ.card';
  const display = {
    title: '合成过程',
    key: 'k1',
    activity: { kindLabel: '合成', status: 'running' },
  };
  const event = { type: '$unknown', unknownType: type, payload: { type, display } };
  return { v: 2, runId: 'r1', seq, ts: seq, kind: 'event', event } as never;
}

async function hostWith(driver: RunDriver): Promise<ToposHost> {
  const home = await tempHome();
  const host = new ToposHost({ home, homedir: home, env: {}, driver });
  await host.createWorkspace('w1', 'w1');
  host.selectWorkspace('w1');
  await host.upsertModel(
    { id: 'p1', displayName: 'x', baseUrl: 'http://127.0.0.1:9', model: 'm', fillUsage: [] },
    'sk',
  );
  await host.selectModel('p1');
  await host.createSession('s1', 'w1');
  return host;
}

describe('派出去的过程没落地，会话也不许卡死', () => {
  it('发过一张再没回音的运行中卡片，下一句话照样跑得起来', async () => {
    // 第一次运行**期间**发出一张还在跑的卡，然后它**再也没有下文**：
    // 运行被中止、宿主重启、收尾帧丢了，三种都会长成这样。
    const { driver, started } = recordingDriver(true);
    const host = await hostWith(driver);
    try {
      await host.submit('s1', '第一句', 'workspace-write');

      await host.submit('s1', '第二句', 'workspace-write');

      // 判据是**真的派活了**，不是"没抛错"：入队的那一条永远不会有人来跑它。
      expect(started).toEqual(['第一句', '第二句']);
    } finally {
      await host.dispose();
    }
  });

  it('父运行一结束就落 idle——门闩上不许挂悬念', async () => {
    const { driver } = recordingDriver(true);
    const host = await hostWith(driver);
    try {
      const seen: string[] = [];
      host.onEnvelope((envelope) => {
        const status = envelope as { type?: string; phase?: string };
        if (status.type === 'status' && status.phase !== undefined) {
          seen.push(status.phase);
        }
      });

      await host.submit('s1', '一句', 'workspace-write');

      expect(seen).toContain('idle');
      expect(host.sessions.get('s1')?.phase).toBe('idle');
    } finally {
      await host.dispose();
    }
  });
});

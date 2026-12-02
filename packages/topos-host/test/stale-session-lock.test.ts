/**
 * **上一个进程留下的会话锁，不许把会话永久锁死。**
 *
 * `resume-old-session.test.ts` 已经钉住了「重启后在历史会话里接着说」，但它的桩
 * 只写会话日志、**从不写锁**——而真实的历史会话一定是被 `createSession` 建出来的，
 * 那一步会往 `locks/sessions/<id>.json` 写下持有者的 pid。于是那条用例常绿，
 * 而用户实测到的是：
 *
 *  1. 旧 host 进程建会话、写锁；
 *  2. 旧 host 被杀或崩掉（`app dev` 重启、`ECONNRESET` 打死）——**锁留在盘上**，
 *     没有任何一处在进程退出时释放它；
 *  3. 新 host 起来，会话表是空的；界面刷新后 `session.list` 仍从盘上列出这个会话，
 *     点进去历史也在；
 *  4. 发一句 → `adoptIfOnDisk` → `acquireLock` 撞上那把死锁 → 抛 `SESSION_LOCKED`
 *     → 被空 `catch` 吞掉 → `require` 抛「会话 X 不存在」。
 *
 * 盘上的实证（用户机器）：`ff0cef23-….json` 里写着 `pid: 91287`，而那个进程早死了。
 *
 * 锁的用处是**挡住两个活着的进程同时写一份会话日志**。持有者已经不在了，它就什么
 * 都没在挡，只是在挡用户。
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { openSessionLog } from '@topos/core';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { acquireLock, readLock } from '@/session-lock.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-stale-lock-'));
  dirs.push(made);
  return made;
}

/**
 * 一个**确定已经死了**的 pid：起一个立刻退出的子进程，拿它的号。
 *
 * 不用 `process.pid + 1` 之类的猜测——那个号可能正好属于某个活着的进程，
 * 用例会在别人的机器上莫名其妙地变色。`spawnSync` 返回时子进程已被回收，
 * 因此它连僵尸都不是（僵尸对 `kill(pid, 0)` 仍然有反应）。
 */
function deadPid(): number {
  const done = spawnSync(process.execPath, ['-e', '']);
  if (done.pid === undefined) {
    throw new Error('起不出子进程，拿不到一个确定已死的 pid');
  }
  return done.pid;
}

const PROFILE = {
  id: 'p1',
  displayName: 'x',
  baseUrl: 'http://127.0.0.1:9',
  model: 'm',
  fillUsage: [],
};

/** 不联网的端点：说一句就收工。 */
function recordingTransport(): { id: string; requests: unknown[]; stream: unknown } {
  const requests: unknown[] = [];
  return {
    id: 'recording',
    requests,
    async *stream(request: unknown): AsyncIterable<never> {
      requests.push(request);
      yield { type: 'message_start', messageId: 'm1' } as never;
      yield { type: 'text_delta', text: '好' } as never;
      yield { type: 'stop', reason: 'end_turn' } as never;
      yield {
        type: 'usage',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      } as never;
    },
  };
}

/** 等这一轮真的收场——`submit` 只负责派活。 */
function settledOf(host: ToposHost, sessionId: string): Promise<void> {
  let started = false;
  return new Promise<void>((resolve) => {
    const stop = host.onEnvelope((envelope) => {
      const status = envelope as { type?: string; sessionId?: string; phase?: string };
      if (status.type !== 'status' || status.sessionId !== sessionId) {
        return;
      }
      if (status.phase === 'running') {
        started = true;
      } else if (status.phase === 'idle' && started) {
        stop();
        resolve();
      }
    });
  });
}

/**
 * 造一个「上一个进程留下的」会话：盘上有日志，**并且有一把它没来得及释放的锁**。
 * 这两样缺一不可——只有日志的桩测不到本文件要测的东西。
 */
async function plantAbandoned(home: string, sessionId: string, pid: number): Promise<void> {
  const host = new ToposHost({ home, homedir: home, env: {} });
  try {
    await host.createWorkspace('w1', 'w1');
    const workspace = await host.workspaceOf('w1');
    await openSessionLog({ store: workspace.events, sessionId }).append([
      { type: 'session.started', sessionId },
      { type: 'user.message', text: '昨天说的那件事' },
    ] as never);
    await acquireLock(host.process.docs, sessionId, pid);
  } finally {
    await host.dispose();
  }
}

async function readyHost(home: string, pid?: number): Promise<ToposHost> {
  const host = new ToposHost({
    home,
    homedir: home,
    env: {},
    transport: recordingTransport() as never,
    ...(pid === undefined ? {} : { pid }),
  });
  host.selectWorkspace('w1');
  await host.upsertModel(PROFILE, 'sk');
  await host.selectModel('p1');
  return host;
}

describe('持有者已经死了的会话锁', () => {
  it('接管它，历史会话照样接得下去', async () => {
    const home = await tempHome();
    await plantAbandoned(home, 'old', deadPid());
    const host = await readyHost(home);
    try {
      const settled = settledOf(host, 'old');

      await host.submit('old', '接着说', 'workspace-write');
      await settled;

      // 接管后锁归当前进程：留着旧 pid 的话，下一次重启会照样撞上它。
      const lock = await readLock(host.process.docs, 'old');
      expect(lock?.pid).toBe(host.pid);
    } finally {
      await host.dispose();
    }
  });

  it('本进程自己握着的锁不算冲突——否则一个会话只发得出第一句', async () => {
    const home = await tempHome();
    await plantAbandoned(home, 'mine', process.pid);
    // 默认 pid 就是本进程：锁上写的正是它自己。
    const host = await readyHost(home);
    try {
      const settled = settledOf(host, 'mine');

      await host.submit('mine', '接着说', 'workspace-write');

      await settled;
      expect((await readLock(host.process.docs, 'mine'))?.pid).toBe(process.pid);
    } finally {
      await host.dispose();
    }
  });

  it('持有者还活着时仍然拒绝，且**说的是被占用，不是不存在**', async () => {
    const home = await tempHome();
    // 本进程是一个如假包换的活持有者；被测 host 报另一个 pid，于是它是"别人的锁"。
    await plantAbandoned(home, 'busy', process.pid);
    const host = await readyHost(home, process.pid + 1);
    try {
      /*
       * 此前这里抛的是「会话 busy 不存在。」——`adoptIfOnDisk` 的空 `catch` 把
       * `SESSION_LOCKED` 换成了一句假话。两个后果：用户按着一条错的线索去找
       * （"我的对话没了？"），排障的人也看不出真正发生了什么。
       */
      await expect(host.submit('busy', '喂', 'workspace-write')).rejects.toThrow(/占用/);
    } finally {
      await host.dispose();
    }
  });
});

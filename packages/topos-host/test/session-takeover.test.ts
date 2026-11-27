/**
 * **被别端握着的会话，用户得有一条出路。**
 *
 * 会话锁挡的是「两个活着的进程同时写一份会话日志」，那条判定是对的。但撞上它的
 * 用户此刻手里只有一句「会话 X 正被 desktop-host pid=4321 占用」——他既不知道
 * 那个 pid 是谁（多半是自己忘了关的另一个窗口），也没有任何按钮可按。
 *
 * 所以给一条**显式的**接管路径：`session.takeover`。
 *
 * ## 为什么必须是显式的一次动作，而不是自动重试
 *
 * 抢过来意味着**两个写者可能同时写同一份日志**——那正是这把锁存在的全部理由。
 * 自动接管等于把锁摘了；而让用户点一下，是把"我知道另一边是我自己"这个判断
 * 交给唯一有资格做它的人。与安装类工具的提问同一条规矩。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { ToposHost } from '@/host.js';
import { acquireLock, readLock } from '@/session-lock.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-takeover-'));
  dirs.push(made);
  return made;
}

/** 一个把会话锁交给**别人**的宿主：本进程的 pid 与锁上写的那个不同。 */
async function hostWithForeignLock(): Promise<ToposHost> {
  const home = await tempHome();
  const host = new ToposHost({ home, homedir: home, env: {}, pid: process.pid + 1 });
  await host.createWorkspace('w1', 'w1');
  host.selectWorkspace('w1');
  // 本测试进程活着，因此这是一把**活着的**锁——存活性判定救不了它。
  await acquireLock(host.process.docs, 's1', process.pid);
  return host;
}

function rpc(method: string, params: Record<string, unknown>) {
  return { jsonrpc: '2.0' as const, id: 1, method, params };
}

describe('强制接管一条被占用的会话', () => {
  it('接管之后锁归本进程', async () => {
    const host = await hostWithForeignLock();
    try {
      await host.takeoverSession('s1');

      expect((await readLock(host.process.docs, 's1'))?.pid).toBe(host.pid);
    } finally {
      await host.dispose();
    }
  });

  it('接管之后这条会话真的能用了——不只是锁换了个名字', async () => {
    const host = await hostWithForeignLock();
    try {
      await host.takeoverSession('s1');

      // 判据是它**在任务列表里、且相位可用**，不是"有个对象"。
      expect((await host.listSessions('w1')).map((one) => one.sessionId)).toContain('s1');
      expect(host.sessions.get('s1')?.phase).toBe('idle');
    } finally {
      await host.dispose();
    }
  });

  it('控制面上有这个方法——界面那个按钮要按得动', async () => {
    const host = await hostWithForeignLock();
    try {
      const response = (await dispatchControl(
        host,
        rpc('session.takeover', { sessionId: 's1' }),
      )) as {
        error?: unknown;
        result?: unknown;
      };

      expect(response.error).toBeUndefined();
      expect((await readLock(host.process.docs, 's1'))?.pid).toBe(host.pid);
    } finally {
      await host.dispose();
    }
  });

  it('缺 sessionId 时如实报错，不去抢一把不知道是谁的锁', async () => {
    const host = await hostWithForeignLock();
    try {
      const response = (await dispatchControl(host, rpc('session.takeover', {}))) as {
        error?: { code: number; message: string };
      };

      // 参数非法是 -32602；而那把锁**一个字节都不许动**。
      expect(response.error?.code).toBe(-32602);
      expect((await readLock(host.process.docs, 's1'))?.pid).toBe(process.pid);
    } finally {
      await host.dispose();
    }
  });
});

/**
 * 被占用时抛出来的那条错误**必须带得出机器可读的码**——界面要靠它决定
 * "该不该摆那个接管按钮"，而不是去匹配一句会改的中文。
 */
describe('被占用时的错误形状', () => {
  it('走控制面回去时带着 SESSION_LOCKED', async () => {
    const host = await hostWithForeignLock();
    try {
      await host.upsertModel(
        { id: 'p1', displayName: 'x', baseUrl: 'http://127.0.0.1:9', model: 'm', fillUsage: [] },
        'sk',
      );
      await host.selectModel('p1');
      // 盘上有日志，内存里没有——`adoptIfOnDisk` 会去取锁，然后撞上别人那把。
      const workspace = await host.workspaceOf('w1');
      const { openSessionLog } = await import('@topos/core');
      await openSessionLog({ store: workspace.events, sessionId: 's1' }).append([
        { type: 'session.started', sessionId: 's1' },
      ] as never);

      const response = (await dispatchControl(
        host,
        rpc('session.submit', { sessionId: 's1', text: '喂', sandboxMode: 'workspace-write' }),
      )) as { error?: { data?: { code?: string } } };

      expect(response.error?.data?.code).toBe('SESSION_LOCKED');
    } finally {
      await host.dispose();
    }
  });
});

/**
 * **三本账仍然是一个进程一份。**
 *
 * design §1 否掉"两个进程并存"用的就是这条：会话锁、模型限流账本、预算
 * **全是进程级单例**，两份各记各的 → "我只跑了一个任务，配额却少了两份"。daemon 化
 * 把桌面那一侧收成一个执行者，这三本账因此必须仍然只有一份——本用例逐条自证。
 *
 * 三条的"一份"落在**不同的层**上，这个区别比结论重要：
 *
 *  - **会话锁**在盘上，跨进程；判据是存活性探测，第二个执行者取不到。
 *  - **限流账本**是模块级 `Map`，一个进程一份，**跨宿主实例共用**（额度是端点按账户
 *    算的，按宿主各造一份就又回到"限了等于没限"）。
 *  - **预算**是宿主一份：同一个宿主上所有会话共用它。于是"一个进程只装一个宿主"
 *    不是风格问题——两个宿主就是两份并发上限。
 *
 * ## 范围：只在 host 包内自证
 *
 * **不覆盖 `@topos/cli`。** 命令行是独立的组合根，自己 `createProcessContext` +
 * `createAgent`，不取会话锁、不限流、不依赖本包——`topos run` 因此仍是第二个执行者，
 * 账本仍会分叉。这是 design §1 明确认下的账（改法要新增一条 CLI → host 的依赖边，
 * 并把"命令行能不能离线单跑"绑死在守护进程上），不是本用例的遗漏。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { rateLimiterFor, resetRateLimiters } from '@/rate-limit-registry.js';

import { holdDriver, openWorkspace, provisionModel, tempHome, withHost } from './support.js';

/** 等一个条件成立。**不许"睡 N 毫秒然后直接断言"**（`control/rules/coding-standards.md`）。 */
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

const hosts: ToposHost[] = [];

afterEach(() => {
  for (const one of hosts.splice(0)) {
    one.dispose();
  }
  resetRateLimiters();
});

function hostOn(home: string, pid?: number): ToposHost {
  const host = new ToposHost({
    home,
    homedir: home,
    env: {},
    ...(pid === undefined ? {} : { pid }),
  });
  hosts.push(host);
  return host;
}

describe('会话锁：第二个执行者取不到', () => {
  it('另一个 pid 想写同一条会话，当场被拒', async () => {
    const home = await tempHome();
    const older = hostOn(home, process.pid);
    await older.createWorkspace('w1', 'w1');
    const newer = hostOn(home, process.pid + 1);

    await older.createSession('s1', 'w1');

    await expect(newer.createSession('s1', 'w1')).rejects.toMatchObject({
      code: 'SESSION_LOCKED',
    });
  });

  it('前一个执行者还回去之后才轮到下一个', async () => {
    const home = await tempHome();
    const older = hostOn(home, process.pid);
    await older.createWorkspace('w1', 'w1');
    const newer = hostOn(home, process.pid + 1);
    await older.createSession('s1', 'w1');

    await older.releaseSessionLocks();

    await expect(newer.createSession('s1', 'w1')).resolves.toMatchObject({ sessionId: 's1' });
  });
});

describe('限流账本：一个进程一份，不是一个宿主一份', () => {
  const profile = {
    id: 'p1',
    displayName: 'local',
    baseUrl: 'http://127.0.0.1:9',
    model: 'demo',
    rpmLimit: 15,
    fillUsage: ['cacheWriteTokens'] as const,
  };

  it('两个宿主拿到的是同一个闸', async () => {
    const homeA = await tempHome();
    const homeB = await tempHome();
    hostOn(homeA);
    hostOn(homeB);

    const first = rateLimiterFor(profile, 'k');
    const second = rateLimiterFor(profile, 'k');

    // **同一性**，不是"两个都不是 undefined"：后者在缓存失效之后照样绿，
    // 而缓存失效的现象与"压根没限流"一模一样（4 个派生运行就是 4 × 15/min）。
    expect(first).toBeDefined();
    expect(second).toBe(first);
  });

  it('换个端点或换把凭证是另一处配额，不共用', () => {
    const mine = rateLimiterFor(profile, 'k');

    expect(rateLimiterFor({ ...profile, baseUrl: 'http://127.0.0.1:10' }, 'k')).not.toBe(mine);
    expect(rateLimiterFor(profile, 'another-key')).not.toBe(mine);
  });
});

describe('预算：宿主一份，所有会话共用', () => {
  it('并发上限对**第二条会话**生效——预算不是一个会话一份', async () => {
    const held = holdDriver();
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s1', 'w1');
        await host.createSession('s2', 'w1');

        void host.submit('s1', '第一句', 'read-only');
        // 轮询到第一条真的占住了预算再发第二条——不许"睡一觉赌它起来了"。
        await waitFor('第一条跑起来', () => held.started.length === 1);
        const second = await host.submit('s2', '第二句', 'read-only');

        // 第二条会话撞上的是**同一份**预算：它没有自己的那一格。
        expect(second.phase).toBe('queued');
        expect(held.started).toEqual(['s1']);
        held.finish('s1');
      },
      { driver: held.driver, maxConcurrentRuns: 1 },
    );
  });

  it('两个宿主就是两份预算——所以一个进程只许装一个宿主', async () => {
    const homeA = await tempHome();
    const homeB = await tempHome();

    expect(hostOn(homeA).runBudget).not.toBe(hostOn(homeB).runBudget);
  });
});

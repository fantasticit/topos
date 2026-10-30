/**
 * **首轮请求并发发出，遮罩仍等全部到齐。**（`openspec/changes/topos-desktop-quit-and-startup-latency` S1）
 *
 * 从前首轮九个请求一个接一个：最慢的 `plugin.list`（要问每个插件的就绪状态，macOS 实测
 * 0.3–0.74 s，Windows 装了 LibreOffice 时推测最多 3 s）排在第三跳，后面六跳全等它。
 * 用可控的 promise 证明它们不是串行的：在任何一个应答之前，互不依赖的那几个已经全部发出。
 */
import { describe, expect, it } from 'vitest';

import { bootstrapHost } from '@/app/composition/host-commands.js';
import type { LiveAction } from '@/app/composition/live-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

interface Pending {
  readonly method: string;
  readonly answer: (value: unknown) => void;
}

const ANSWERS: Record<string, unknown> = {
  'workspace.list': [{ id: 'w1', name: 'w1' }],
  'model.list': {},
  'plugin.list': [],
  'desktop.settings': { workspaceId: 'w1' },
  'workspace.select': {},
  'plugin.commands': { commands: [], reserved: [] },
  'session.list-all': [],
  'expert.list': [],
  'desktop.remember-workspace': {},
};

/** 每个请求都挂着，直到用例亲手放行。 */
function heldBridge(): { bridge: HostBridge; pending: Pending[] } {
  const pending: Pending[] = [];
  const bridge: HostBridge = {
    call: (method) =>
      new Promise((resolve) => {
        pending.push({ method, answer: resolve });
      }),
    attach() {},
    subscribe: () => () => undefined,
    close() {},
    closed: new Promise(() => undefined),
  };
  return { bridge, pending };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    await Promise.resolve();
  }
}

/** 放行此刻挂着的全部请求，返回放行的是哪些。 */
async function releaseAll(pending: Pending[]): Promise<string[]> {
  const batch = pending.splice(0);
  for (const one of batch) {
    one.answer(ANSWERS[one.method]);
  }
  await settle();
  return batch.map((one) => one.method);
}

describe('首轮请求并发', () => {
  it('互不依赖的四个请求在任何应答之前全部发出', async () => {
    const { bridge, pending } = heldBridge();
    void bootstrapHost(bridge, () => undefined);
    await settle();

    expect(pending.map((one) => one.method).sort()).toEqual([
      'desktop.settings',
      'model.list',
      'plugin.list',
      'workspace.list',
    ]);
  });

  it('选中工作区那一轮与它不依赖选中的请求同时发出，整条首轮只等三跳', async () => {
    const { bridge, pending } = heldBridge();
    let bootstrapped = false;
    void bootstrapHost(bridge, (action: LiveAction) => {
      if (action.type === 'hydrate' && action.bootstrapped === true) {
        bootstrapped = true;
      }
    });
    await settle();

    const rounds: string[][] = [];
    for (let i = 0; i < 6 && !bootstrapped; i += 1) {
      rounds.push((await releaseAll(pending)).sort());
    }

    expect(bootstrapped).toBe(true);

    expect(rounds[1]).toEqual(['expert.list', 'session.list-all', 'workspace.select']);
    // 命令表要在选中之后读（宿主按当前工作区合入保留名），所以单独占一跳。
    expect(rounds[2]).toEqual(['plugin.commands']);
    expect(rounds.length).toBeLessThanOrEqual(4);
  });

  it('遮罩仍等全部到齐：最慢的那个没回来之前不置「已就绪」', async () => {
    const { bridge, pending } = heldBridge();
    let bootstrapped = false;
    void bootstrapHost(bridge, (action: LiveAction) => {
      if (action.type === 'hydrate' && action.bootstrapped === true) {
        bootstrapped = true;
      }
    });
    await settle();
    const slow = pending.find((one) => one.method === 'plugin.list');
    pending.splice(pending.indexOf(slow as Pending), 1);

    for (let i = 0; i < 6; i += 1) {
      await releaseAll(pending);
    }
    expect(bootstrapped).toBe(false);

    slow?.answer([]);
    for (let i = 0; i < 6; i += 1) {
      await releaseAll(pending);
    }
    expect(bootstrapped).toBe(true);
  });
});

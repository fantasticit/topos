import { createLaunchpadService } from '@/features/launchpad/data/launchpad-service.js';
/**
 * **召唤是一次真的状态变更，不是一段文本**（`topos-expert-market` D4）。
 *
 * 这份用例守的是控制面那一侧：选中之后**真的发出去了 RPC**，而且参数说得清召唤的是
 * 谁。本仓栽过的坑是它的反面——「用户选了，界面上有个漂亮的芯片，而运行时一切照旧，
 * 且不报错」（`AppComposer.tsx` 与 `summon-rpc.ts` 两处各写过一遍）。
 *
 * 因此每一条断言都落在 `host.calls` 上，而不是落在某个 state 上：state 变了而 RPC
 * 没发，正是那个失败形态本身。
 */
import { describe, expect, it } from 'vitest';

import { flushPendingSummon } from '@/features/launchpad/application/flush-pending-summon.js';
import {
  clearSummon,
  currentSummon,
  listSummonable,
  selectSummon,
} from '@/features/launchpad/data/summon-commands.js';

import { createFakeHost } from '../../../fake-host.js';

type FakeHost = ReturnType<typeof createFakeHost>;

/** 只认召唤那四条，其余照常交给假宿主。 */
function summonBridge(reply: Partial<Record<string, unknown>> = {}, fail?: string): FakeHost {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  return Object.assign(host, {
    async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
      if (method.startsWith('summon.')) {
        host.calls.push({ method, ...(params === undefined ? {} : { params }) });
        if (fail === method) {
          throw new Error('宿主拒了这一次召唤');
        }
        return reply[method] ?? {};
      }
      return inner(method, params);
    },
  });
}

const CATALOG = {
  'summon.list': {
    experts: [{ provider: 'expert-package', id: 'ui-designer', lead: 'UI Designer', members: [] }],
    groups: [
      {
        provider: '@fixture/roster',
        id: 'software-company',
        lead: 'tech-lead',
        members: ['engineer'],
      },
    ],
  },
};

describe('列出召唤得动的', () => {
  it('带上工作区标识去问——不带的话宿主拒空串，而界面上与「这台机器上一个都没装」同形', async () => {
    const host = summonBridge(CATALOG);

    await listSummonable(host, { workspaceId: 'w1' });

    expect(host.calls.find((one) => one.method === 'summon.list')?.params).toMatchObject({
      workspaceId: 'w1',
    });
  });

  it('两栏分开读回来', async () => {
    const host = summonBridge(CATALOG);

    const catalog = await listSummonable(host, { workspaceId: 'w1' });

    expect(catalog.experts.map((one) => one.id)).toEqual(['ui-designer']);
    expect(catalog.groups.map((one) => one.id)).toEqual(['software-company']);
  });

  it('失败往上抛，不吞成一份空目录——两者在屏幕上同形，而下一步完全不同', async () => {
    const host = summonBridge(CATALOG, 'summon.list');

    await expect(listSummonable(host, { workspaceId: 'w1' })).rejects.toThrow();
  });
});

describe('这一段带着谁', () => {
  it('宿主说 null 就是不带，不是「答不上来」', async () => {
    const host = summonBridge({ 'summon.current': { summoned: null } });

    expect(await currentSummon(host, { sessionId: 's1', workspaceId: 'w1' })).toBeNull();
  });

  it('读得出 kind 与 id 两栏——只读 id 的话，同名的专家与团分不开', async () => {
    const host = summonBridge({
      'summon.current': { summoned: { provider: '@fixture/roster', id: 'software-company' } },
    });

    expect(await currentSummon(host, { sessionId: 's1', workspaceId: 'w1' })).toEqual({
      provider: '@fixture/roster',
      id: 'software-company',
    });
  });

  it('认不出的 kind 当成没带——猜一个的后果是界面上挂着一枚指向别人的芯片', async () => {
    const host = summonBridge({ 'summon.current': { summoned: { kind: '???', id: 'x' } } });

    expect(await currentSummon(host, { sessionId: 's1', workspaceId: 'w1' })).toBeNull();
  });
});

describe('召唤与取消', () => {
  it('召唤发出 summon.select，且 kind 与 id 一起带上', async () => {
    const host = summonBridge();

    await selectSummon(host, {
      sessionId: 's1',
      workspaceId: 'w1',
      ref: { provider: '@fixture/roster', id: 'software-company' },
    });

    expect(host.calls.find((one) => one.method === 'summon.select')?.params).toMatchObject({
      sessionId: 's1',
      workspaceId: 'w1',
      provider: '@fixture/roster',
      id: 'software-company',
    });
  });

  it('取消发出 summon.clear，不是 select 一个空 id', async () => {
    const host = summonBridge();

    await clearSummon(host, { sessionId: 's1', workspaceId: 'w1' });

    expect(host.calls.map((one) => one.method)).toContain('summon.clear');
    expect(host.calls.some((one) => one.method === 'summon.select')).toBe(false);
  });
});

describe('会话建出来之前选的那一次', () => {
  it('会话一出现就落下去——不落的话，用户选了而运行时一切照旧', async () => {
    const host = summonBridge();

    await flushPendingSummon({
      service: createLaunchpadService(host),
      workspaceId: 'w1',
      sessionId: 's1',
      chosen: { provider: 'expert-package', id: 'ui-designer' },
    });

    expect(host.calls.find((one) => one.method === 'summon.select')?.params).toMatchObject({
      sessionId: 's1',
      id: 'ui-designer',
    });
  });

  it('没选过（undefined）时一个字都不发——它与「选了不带」是两回事', async () => {
    const host = summonBridge();

    await flushPendingSummon({
      service: createLaunchpadService(host),
      workspaceId: 'w1',
      sessionId: 's1',
      chosen: undefined,
    });

    expect(host.calls.some((one) => one.method.startsWith('summon.'))).toBe(false);
  });

  it('显式取消（null）照样要落——它得压过会话上次带着的那位', async () => {
    const host = summonBridge();

    await flushPendingSummon({
      service: createLaunchpadService(host),
      workspaceId: 'w1',
      sessionId: 's1',
      chosen: null,
    });

    expect(host.calls.some((one) => one.method === 'summon.clear')).toBe(true);
  });

  it('会话还是空的时候什么都不发，不会拿一个空标识去写', async () => {
    const host = summonBridge();

    await flushPendingSummon({
      service: createLaunchpadService(host),
      workspaceId: 'w1',
      sessionId: null,
      chosen: { provider: 'expert-package', id: 'ui-designer' },
    });

    expect(host.calls.some((one) => one.method.startsWith('summon.'))).toBe(false);
  });

  it('没连上宿主时什么都不发，也不抛——那一刻本来就还没有连接', async () => {
    await expect(
      flushPendingSummon({
        service: createLaunchpadService(undefined),
        workspaceId: 'w1',
        sessionId: 's1',
        chosen: { provider: 'expert-package', id: 'ui-designer' },
      }),
    ).resolves.toBeUndefined();
  });
});

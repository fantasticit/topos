/**
 * **Wire**：团队活动面板真的接进了 `App` 的对话页，而不是一个只有单测认识的孤儿组件
 * （`rules/tdd-workflow.md`「Wire 阶段」）。
 *
 * 这条走的是整条真通路：宿主报 `summon.list` / `summon.current`（这一段带着哪个团、
 * 团里有谁）→ `useSummon` → `AppShell` → `ActiveDock` 判形态 → `TeamActivityPanel`；
 * 同时一帧 `work.delta` 经 `applyEnvelope` 折进 `workTrees` 成为名册那几格的分母，
 * 一次 `team.blackboard.read` 经 `useTeamBoardRefresh` 折进 `live.board` 成为未读那一格。
 *
 * **本仓出过「有实现、有用例、有导出、全仓零调用者」的先例**（`orphanJobsOf`），
 * 所以这一条钉的是那两个 prop **各自**有没有真的接上：
 *
 *  - 删掉 `AppShell.tsx` 的 `summon={...}` → 整块面板退回通用形态，前两条断言红；
 *  - 删掉 `board={props.board}` → **typecheck 照样过**（`board?:` 是可选的），
 *    `TeamActivityPanel` 走 `board === undefined ? 0`，「N 条未读」永久读 0，
 *    而屏幕上没有一处说得出为什么——第三条断言就是为这一半立的。
 *
 * 上一版的注释写着"那两个 prop"，但断言只碰了 `summon` 那一半，`board` 一个字没测
 * （评审 finding 1）。**注释自己把那个洞写在了脸上**，这一版把洞补上而不是改注释。
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import type { ServerFrame } from '@topos/core/protocol';
import type { WorkItemView } from '@topos/plugin-work/wire';

import { createFakeHost } from '../fake-host.js';
import { WORK_DELTA_EVENT } from '@topos/plugin-work/wire';

afterEach(cleanup);

const TEAM_LISTING = {
  id: 'research-team',
  lead: 'chief-editor',
  displayName: '研究小组',
  members: [
    { id: 'chief-editor', name: '沈砚', profession: '研究主编', role: 'leader' },
    { id: 'researcher', name: '林澈', profession: '课题研究员', role: 'member' },
  ],
  provider: '@fixture/roster',
};

function baselineFrame(items: readonly WorkItemView[]): ServerFrame {
  return {
    v: 2,
    runId: 'r1',
    seq: 1,
    ts: 1,
    kind: 'event',
    event: { type: WORK_DELTA_EVENT, reset: true, added: items },
  } as unknown as ServerFrame;
}

/**
 * 一台**已经配置好**的机器：有称呼、有工作区、有模型；外加这一段带着一个团。
 * 三样齐了引导页才不出现（`onboarding-steps.ts` 的 `missingSteps`），而引导页盖住整屏
 * 时对话页压根没渲染。
 */
function teamHost(): ReturnType<typeof createFakeHost> {
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'model.list') {
      return { currentId: 'p1', profiles: [{ id: 'p1', displayName: '主模型' }] };
    }
    if (method === 'desktop.settings') {
      return { nameSkipped: true, workspaceId: 'main' };
    }
    if (method === 'summon.list') {
      return { experts: [], groups: [TEAM_LISTING] };
    }
    if (method === 'summon.current') {
      return { summoned: { provider: '@fixture/roster', id: 'research-team' } };
    }
    /*
     * 黑板那一路：两条记录、游标空着（一条都没读过）——未读因此是 2。
     * `useTeamBoardRefresh` 在会话 + 团队定下来之后自己会来读这一下。
     */
    if (method === 'plugin.call' && params?.method === 'team.blackboard.read') {
      return {
        topics: ['w-1'],
        cursor: {},
        entries: [
          { seq: 1, by: 'researcher', topic: 'w-1', content: '端点清单', at: 1 },
          { seq: 2, by: 'researcher', topic: 'w-1', content: '补一条', at: 2 },
        ],
      };
    }
    return original(method, params);
  };
  return host;
}

/** 轮询等一个条件成立。**tick 是轮询节拍，不是"睡 N 毫秒再断言"**。 */
async function waitUntil(predicate: () => boolean): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > 5_000) {
      throw new Error('等待条件超时');
    }
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 10);
      });
    });
  }
}

describe('团队活动面板接进对话页', () => {
  it('宿主说这一段带着一个团，对话页右侧就是团队形态的面板，而不是通用面板', async () => {
    // jsdom 缺省视口（1024）窄于折叠断点，那时面板收成一枚徽章、一行都不渲染。
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: 1600,
    });
    const host = teamHost();
    render(
      <App
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
        bridge={host}
      />,
    );
    await waitUntil(() => document.querySelector('[data-onboarding]') === null);
    fireEvent.click(document.querySelector('[data-inspector-toggle]') as HTMLElement);
    await act(async () => {
      host.emit({
        type: 'frame',
        sessionId: 'a',
        frame: baselineFrame([
          {
            id: 'w-1',
            title: '收集竞品端点',
            status: 'in_progress',
            scope: 'session',
            assignee: 'topos.team.member',
            assigneeRef: 'researcher',
          },
        ]),
      });
    });
    await waitUntil(() => document.querySelector('[data-team-activity]') !== null);

    const panel = document.querySelector('[data-team-activity]');
    expect(panel?.getAttribute('data-team-id')).toBe('research-team');
    // 通用面板那条路让位——两种形态不叠加。
    expect(document.querySelector('[data-active-dock-list]')).toBeNull();
    // 分母来自工作项树那一帧：名册与树真的对上了（一期的 `assigneeRef` 在这里生效）。
    expect(
      document.querySelector('[data-team-member="researcher"]')?.getAttribute('data-member-total'),
    ).toBe('1');

    /*
     * **`board` 那一半**：两条记录、游标空着，未读该是 2。等它到位——黑板是另一次
     * RPC，与工作项那一帧各走各的节奏；轮询到条件成立，不是睡一段固定时间。
     */
    await waitUntil(
      () => document.querySelector('[data-team-stat="unread"]')?.getAttribute('data-value') === '2',
    );
  });
});

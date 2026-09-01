/**
 * **Wire**：团队活动面板真的接进了 `App` 的对话页，而不是一个只有单测认识的孤儿组件
 * （`rules/tdd-workflow.md`「Wire 阶段」）。
 *
 * 这条走的是整条真通路：宿主报 `summon.list` / `summon.current`（这一段带着哪个团、
 * 团里有谁）→ `useSummon` → `AppShell` → `ActiveDock` 判形态 → `TeamActivityPanel`；
 * 同时一帧 `work.delta` 经 `applyEnvelope` 折进 `workTrees`，成为名册那几格的分母。
 *
 * **本仓出过「有实现、有用例、有导出、全仓零调用者」的先例**（`orphanJobsOf`），
 * 所以这一条钉的正是那两个 prop 有没有真的接上：把 `AppShell.tsx` 里
 * `summon={...}` 那一行删掉，这条当场红。
 */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/App.js';
import { initialState } from '@/app-state.js';
import type { ServerFrame, WorkItemView } from '@topos/core/protocol';

import { createFakeHost } from './fake-host.js';

afterEach(cleanup);

const TEAM_LISTING = {
  id: 'research-team',
  lead: 'chief-editor',
  displayName: '研究小组',
  members: [
    { id: 'chief-editor', name: '沈砚', profession: '研究主编', role: 'leader' },
    { id: 'researcher', name: '林澈', profession: '课题研究员', role: 'member' },
  ],
  skills: [],
  source: 'team-md',
};

function baselineFrame(items: readonly WorkItemView[]): ServerFrame {
  return {
    v: 1,
    runId: 'r1',
    seq: 1,
    ts: 1,
    kind: 'event',
    event: { type: 'work.delta', reset: true, added: items },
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
      return { experts: [], teams: [TEAM_LISTING] };
    }
    if (method === 'summon.current') {
      return { summoned: { kind: 'team', id: 'research-team' } };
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
  });
});

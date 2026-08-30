/**
 * **界面上「这一段带着谁」只有一份真相。**
 *
 * ## 修之前是什么样
 *
 * 宿主那侧互斥是对的：`summon.select` 与 `team.select` 写同一份 `team.json`
 * （`team-rpc.ts` 的 `selectTeam` 就是 `applySummon(..., { kind: 'team', id })`）。
 * **界面侧却是两份**：`use-team-picker.ts` 的 `hostTeam`（读 `team.current`）与
 * `use-summon.ts` 的 `hostSummon`（读 `summon.current`），之间没有任何互相通知。
 *
 * 两个实测形态，**两边都零报错**：
 *
 *  1. 在已有会话里召唤一个专家团 → 成员卡照常出现（那来自 agent 事件），而**看板的
 *     「留言」区一直是空的**。看板吃的是前者（`App.tsx` 把 `teamPicker.currentTeam`
 *     递给 `useTeamBoardRefresh`），而那一份只会因一次 `onOpenTeams` 重取——唯一的
 *     调用点是敲 `/`。用户得碰巧敲一下才看得见留言。
 *  2. 先召唤专家、再从 `/` 选团队 → 芯片仍挂着那位专家，而这一轮真正装的是团章。
 *     `use-summon.ts` 的头注释逐字预言过它：「芯片说带着甲，`/` 里标着当前是乙」。
 *
 * ## 判据
 *
 * 两条各钉一个形态，都落在**看得见的后果**上（读了哪块板 / 芯片指着谁），不落在
 * 某个 state 上：state 对而后果错，正是这两个形态本身。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/App.js';
import { applyFrame, emptyTranscript } from '@/transcript-model.js';
import { initialState } from '@/app-state.js';

import { createFakeHost } from './fake-host.js';

afterEach(cleanup);

const REVIEW_TEAM = { kind: 'team', id: 'review', lead: 'lead', members: [], skills: [] };
const DESIGNER = { kind: 'expert', id: 'ui-designer', lead: 'UI', members: [], skills: [] };

/**
 * 一台既召唤得动专家与专家团、也答得出黑板的机器。
 *
 * **`summon.current` 与 `team.current` 都跟着落盘那一份走**——真宿主上它们读的就是
 * 同一个字段（`session-team.ts`），造一个两者说法不一的假宿主等于替被测代码
 * 圆掉那个 bug。
 */
function machine() {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  let summoned: { kind: string; id: string } | null = null;
  host.call = async (method, params) => {
    const fallback = await inner(method, params);
    if (method === 'desktop.settings') {
      return { nameSkipped: true };
    }
    if (method === 'model.list') {
      return { currentId: 'm', profiles: [{ id: 'm', displayName: 'm' }] };
    }
    if (method === 'workspace.list') {
      return [{ id: 'w1', name: 'w1' }];
    }
    if (method === 'session.list') {
      return [{ sessionId: 's1', workspaceId: 'w1', phase: 'idle', pendingRequests: [] }];
    }
    if (method === '@topos/plugin-subagent.list' || method === '@topos/plugin-team.list') {
      return { experts: [DESIGNER], teams: [REVIEW_TEAM] };
    }
    if (method === '@topos/plugin-subagent.current' || method === '@topos/plugin-team.current') {
      return { summoned };
    }
    if (method === '@topos/plugin-subagent.select' || method === '@topos/plugin-team.select') {
      summoned = { kind: String(params?.kind), id: String(params?.id) };
      host.emit({ type: 'configuration', namespace: 'session.assets' });
      return { summoned };
    }
    if (method === '@topos/plugin-subagent.clear' || method === '@topos/plugin-team.clear') {
      summoned = null;
      return { summoned: null };
    }
    if (method === 'team.list') {
      return { names: ['review'], builtin: [] };
    }
    if (method === 'team.current') {
      return { name: summoned?.kind === 'team' ? summoned.id : null };
    }
    if (method === '@topos/plugin-team.board-read') {
      return {
        topics: summoned?.kind === 'team' ? ['item'] : [],
        entries:
          summoned?.kind === 'team'
            ? [{ seq: 1, by: 'lead', topic: 'item', content: summoned.id, at: 1 }]
            : [],
      };
    }
    return fallback;
  };
  return host;
}

/** 一条已经建出来的会话：选中立刻落得下去。 */
function withSession() {
  return {
    ...initialState(),
    workspaceId: 'w1',
    route: 'transcript' as const,
    currentSessionId: 's1',
    sessions: [{ sessionId: 's1', workspaceId: 'w1', phase: 'idle' as const, pendingRequests: [] }],
  };
}

async function openSlash(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const input = await waitFor(() => {
    const node = document.querySelector('[data-composer-input]') as HTMLElement | null;
    if (node === null) {
      throw new Error('还没渲染出输入框');
    }
    return node;
  });
  input.focus();
  await user.keyboard('/');
}

async function pick(user: ReturnType<typeof userEvent.setup>, selector: string): Promise<void> {
  const row = await waitFor(
    () => {
      const node = document.querySelector(selector) as HTMLElement | null;
      if (node === null) {
        throw new Error(`/ 里没有 ${selector}`);
      }
      return node;
    },
    { timeout: 5_000 },
  );
  await user.click(row);
}

function boardReads(host: ReturnType<typeof machine>): readonly unknown[] {
  return host.calls
    .filter((one) => one.method === '@topos/plugin-team.board-read')
    .map((one) => one.params?.sessionId);
}

describe('看板跟着召唤那一份走', () => {
  /**
   * **召唤一个专家团之后，看板立刻去读那个团的板。**
   *
   * 修之前：这一下发的是 `summon.select`，而看板吃的是团队那一份缓存——它此刻仍是
   * `null`，于是 `useTeamBoardRefresh` 直接清板 return，一次 `team.blackboard.read`
   * 都不发。屏幕上是一块空板，零报错。
   */
  it('从 / 召唤一个专家团，看板就去读那个团的板——不必等用户再敲一次 /', async () => {
    const user = userEvent.setup();
    const host = machine();
    const transcript = applyFrame(emptyTranscript(), {
      kind: 'event',
      v: 1,
      seq: 1,
      ts: 1,
      runId: 'r',
      event: {
        type: 'member.started',
        member: 'lead',
        workItemId: 'item',
        expert: 'researcher',
        task: 'task',
      },
    } as never);
    render(<App initial={withSession()} bridge={host} transcript={transcript} />);

    await openSlash(user);
    await pick(
      user,
      '[data-slash-menu] [data-plugin-owner="@topos/plugin-team"][data-command-id="review"]',
    );

    /*
     * 轮询期限放宽到 5s：整份用例并发跑时这一串（打开 `/` → 点中 → 落盘 → 读板）
     * 实测要 3s 以上，而 `waitFor` 缺省只等 1s。**这不是墙钟等待**——条件一成立
     * 就往下走，放宽的只是判超时的那条线。
     */
    await waitFor(
      () => {
        expect(boardReads(host)).toContain('s1');
        expect(document.querySelector('[data-entry-seq="1"]')?.textContent).toContain('review');
      },
      { timeout: 5_000 },
    );
  });

  /**
   * **召唤的是一位专家时不许去读任何一块板。**
   *
   * 那时确实没有团队（互斥落在宿主同一个字段上），留着上一个团的板就是把别人团里的
   * 结论摆在屏幕上。这一条同时挡住"把 `summoned.id` 无条件当团队名"那种改法。
   */
  it('召唤的是一位专家时，一块板都不读', async () => {
    const user = userEvent.setup();
    const host = machine();
    render(<App initial={withSession()} bridge={host} />);

    await openSlash(user);
    await pick(
      user,
      '[data-slash-menu] [data-plugin-owner="@topos/plugin-subagent"][data-command-id="ui-designer"]',
    );

    await waitFor(
      () => {
        expect(document.querySelector('[data-summon-chip]')?.getAttribute('data-summon-id')).toBe(
          'ui-designer',
        );
      },
      { timeout: 5_000 },
    );
    expect(boardReads(host)).toEqual([]);
  });
});

describe('芯片与 / 说的是同一件事', () => {
  /**
   * **先召唤专家、再从 `/` 选团队，芯片要跟着变成那个团队。**
   *
   * 修之前那一下发的是 `team.select`，只动团队那一份缓存；召唤那一份不知道人已经
   * 换过，于是芯片仍挂着那位专家，而这一轮真正装的是团章。零报错。
   */
  it('从 / 的团队那一档选一个，芯片跟着换人', async () => {
    const user = userEvent.setup();
    const host = machine();
    render(<App initial={withSession()} bridge={host} />);

    await openSlash(user);
    await pick(
      user,
      '[data-slash-menu] [data-plugin-owner="@topos/plugin-subagent"][data-command-id="ui-designer"]',
    );
    await waitFor(
      () => {
        expect(document.querySelector('[data-summon-chip]')).not.toBeNull();
      },
      { timeout: 5_000 },
    );

    await openSlash(user);
    await pick(
      user,
      '[data-slash-menu] [data-plugin-owner="@topos/plugin-team"][data-command-id="review"]',
    );

    await waitFor(
      () => {
        const chip = document.querySelector('[data-summon-chip]');
        expect(chip?.getAttribute('data-summon-id')).toBe('review');
        expect(chip?.getAttribute('data-summon-kind')).toBe('team');
      },
      { timeout: 5_000 },
    );
  });
});

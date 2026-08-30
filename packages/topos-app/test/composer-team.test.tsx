/**
 * 团队的**选中语义**（`topos-team-runtime` tasks 4）。
 *
 * `+` 号那一档与页脚那一格已经撤了（用户裁决：不再让人在发消息前手工挑团队，
 * 见 `composer-team-removed.test.tsx`），本文件因此只剩两条仍然活着的路：
 * 斜杠命令里的团队分区、以及会话建出来之前选的那一次。
 *
 * 它与旁边的技能 / 专家长得像，**语义完全不同**：那两个走 `placeMention`，往编辑器里
 * 插一段 `@skill{x}` 文本，模型可看可不看；团队决定的是这次运行**装不装黑板、装不装
 * 编排权闸门、系统提示词里有没有团章**，三样都在装配那一刻定死。一段文本改变不了
 * 它们——照着 mention 做出来的效果是「用户选了团队，界面上有个漂亮的芯片，而运行时
 * 一切照旧」，且不报错。
 *
 * 因此本文件的两条判据是：**选中要发出 RPC**，且**编辑器里一个字都不多**。
 *
 * ## 选中发的是 `@topos/plugin-team.select`，不是 `@topos/plugin-team.select`
 *
 * 界面上「这一段带着谁」此前有**两份互不通知的缓存**（团队一份、召唤一份），而两份
 * 读的是宿主同一个字段——漂移的现象是「芯片说带着甲，`/` 里标着当前是乙」，两边都
 * 零报错。并作一份之后，从 `/` 选一个团队与召唤一个专家团走的是同一条路
 * （宿主那边 `@topos/plugin-team.select` 本来就是 `applySummon(..., { kind: 'team', id })`）。
 *
 * 「会话建出来之前选的那一次」原本在本文件末尾，判据落在 `flushPendingTeam` 上；
 * 那个函数连同它那份缓存一起退役，同一组语义（没选过 / 显式取消 / 没有会话 /
 * 没连上宿主）逐条都在 `summon-commands.test.ts` 上。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/App.js';
import { initialState } from '@/app-state.js';

import { createFakeHost } from './fake-host.js';

/** 待答那一摆的最小入参：有它输入框才切到应答面（`AnsweringComposer`）。 */

afterEach(() => {
  cleanup();
});

/** 只认团队相关的三个方法，其余照常交给假宿主。 */
function teamBridge(current: string | null = null): ReturnType<typeof createFakeHost> {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  return Object.assign(host, {
    async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
      if (method === '@topos/plugin-team.list') {
        host.calls.push({ method, ...(params === undefined ? {} : { params }) });
        return {
          teams: ['review', 'research-brief'].map((id) => ({
            kind: 'team',
            id,
            lead: id,
            members: [],
            skills: [],
          })),
        };
      }
      if (method === '@topos/plugin-team.current') {
        host.calls.push({ method, ...(params === undefined ? {} : { params }) });
        return { summoned: current === null ? null : { kind: 'team', id: current } };
      }
      if (method === '@topos/plugin-team.select') {
        host.calls.push({ method, ...(params === undefined ? {} : { params }) });
        return { summoned: { kind: 'team', id: params?.id } };
      }
      return inner(method, params);
    },
  });
}

/**
 * 一个**会中途长出新团队**的宿主：第一次 `@topos/plugin-team.list` 只有 `review`，之后多一个
 * `fresh`。模型可以在会话中途 `team_create` 出一个新团队，而一份开场缓存里没有它
 * ——用户刚让它建完，选择器里却找不到。
 */
function growingTeamBridge(): ReturnType<typeof createFakeHost> {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  let listed = 0;
  return Object.assign(host, {
    async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
      if (method === '@topos/plugin-team.list') {
        host.calls.push({ method, ...(params === undefined ? {} : { params }) });
        listed += 1;
        return {
          teams: (listed <= 1 ? ['review'] : ['review', 'fresh']).map((id) => ({
            kind: 'team',
            id,
            lead: id,
            members: [],
            skills: [],
          })),
        };
      }
      if (method === '@topos/plugin-team.current') {
        host.calls.push({ method, ...(params === undefined ? {} : { params }) });
        return { summoned: null };
      }
      return inner(method, params);
    },
  });
}

/** 一条已经建出来的会话：选团队立刻落得下去。 */
function withSession() {
  return {
    ...initialState(),
    workspaceId: 'w1',
    route: 'transcript' as const,
    currentSessionId: 's1',
    sessions: [{ sessionId: 's1', workspaceId: 'w1', phase: 'idle' as const, pendingRequests: [] }],
  };
}

async function waitForComposerInput(): Promise<HTMLElement> {
  return waitFor(() => {
    const node = document.querySelector('[data-composer-input]') as HTMLElement | null;
    if (node === null) {
      throw new Error('还没渲染出输入框');
    }
    return node;
  });
}

function composerText(): string {
  return (document.querySelector('[data-composer-input]') as HTMLElement | null)?.textContent ?? '';
}

describe('/ 里的团队分区', () => {
  it('列得出团队，且它标着自己是团队而不是技能', async () => {
    const host = teamBridge();
    const user = userEvent.setup();
    render(<App initial={withSession()} bridge={host} />);
    const input = await waitForComposerInput();
    input.focus();
    await user.keyboard('/');

    await waitFor(() => {
      expect(
        document.querySelector(
          '[data-slash-menu] [data-plugin-owner="@topos/plugin-team"][data-command-id="review"]',
        ),
      ).not.toBeNull();
    });
  });

  it('唤起时重新取一次清单——模型可能刚刚 team_create 出一个新的', async () => {
    const host = growingTeamBridge();
    const user = userEvent.setup();
    render(<App initial={withSession()} bridge={host} />);
    const input = await waitForComposerInput();
    input.focus();

    await user.keyboard('/');

    await waitFor(() => {
      // 开场那一份缓存里没有它；不重新取的话，用户刚让模型建完就在这儿找不到。
      expect(document.querySelector('[data-slash-menu] [data-command-id="fresh"]')).not.toBeNull();
    });
  });

  it('选中发出 @topos/plugin-team.select，**而且编辑器里一个字都不多**——它不是 mention', async () => {
    const host = teamBridge();
    const user = userEvent.setup();
    render(<App initial={withSession()} bridge={host} />);
    const input = await waitForComposerInput();
    input.focus();
    await user.keyboard('/');
    const row = await waitFor(() => {
      const node = document.querySelector(
        '[data-slash-menu] [data-plugin-owner="@topos/plugin-team"][data-command-id="review"]',
      ) as HTMLElement | null;
      if (node === null) {
        throw new Error('/ 里没有团队这一分区');
      }
      return node;
    });

    await user.click(row);

    await waitFor(() => {
      expect(
        host.calls.find((one) => one.method === '@topos/plugin-team.select')?.params,
      ).toMatchObject({
        kind: 'team',
        id: 'review',
      });
    });
    // 走 mention 的那一版会在这里留下 `@team{review}`；不收草稿的那一版会留下 `/`。
    expect(composerText()).toBe('');
  });
});

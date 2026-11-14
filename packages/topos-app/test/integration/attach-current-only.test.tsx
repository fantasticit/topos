import { createConversationService } from '@/features/conversation/data/conversation-service.js';
import { useMemo } from 'react';
/**
 * **只订用户真正打开的那一条会话。**
 *
 * ## 用户报的现象
 *
 * 「历史任务较多的情况下，重启应用后打开页面，卡顿明显。」
 *
 * ## 根因
 *
 * 拉工作区那一路对 `session.list` 里的**每一条**会话都 `attach`，而宿主收到 attach
 * 会把那条会话的整份日志投影成帧补过来（`history-replay.ts`）。于是开场那一下的代价
 * 是**整个工作区的历史**，而用户屏幕上只看得见一条。实测一个装了十一条会话的工作区，
 * 开场推来两千零六十五帧、九百多 KB——其中十条的内容一眼都不会被看到。
 *
 * ## 为什么"晚点再订"是安全的
 *
 * `attach` 本来就是**补齐**语义：它从第 0 号帧起把内存里的帧全发一遍，再补一份未决
 * 名单与队列快照（`host.ts` 的 `attach`）。所以晚订不会漏——一条在后台跑着的会话，
 * 用户点开它的那一刻照样拿得到完整的一段。
 *
 * 而侧栏要的那两样都不走帧：相位由 `status` **广播**、新会话由 `session` 广播
 * （`host.ts` 的 `broadcast`，不看订阅）。列表因此照常动。
 *
 * ## 判据
 *
 * 落在**这条连接上订过哪些会话**，不落在"发了几条 RPC"：后者换个实现就得改，
 * 而前者正是那两千帧的唯一闸门。
 */
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { loadWorkspaceScope } from '@/app/composition/host-commands.js';
import { useSessionAttach } from '@/features/conversation/application/use-session-attach.js';

import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

/** 让 `session.list` 答出三条会话——工作区里躺着历史，正是这条缺陷的前提。 */
function hostWithHistory(): ReturnType<typeof createFakeHost> {
  const host = createFakeHost();
  const call = host.call.bind(host);
  return Object.assign(host, {
    call: async (method: string, params?: Record<string, unknown>) =>
      method === 'session.list'
        ? [
            { sessionId: 'a', workspaceId: 'w', phase: 'idle' },
            { sessionId: 'b', workspaceId: 'w', phase: 'idle' },
            { sessionId: 'c', workspaceId: 'w', phase: 'idle' },
          ]
        : call(method, params),
  });
}

describe('打开一个工作区', () => {
  it('一条会话都不订——订全部等于开场就把整个工作区的历史拉过来', async () => {
    const host = hostWithHistory();

    await loadWorkspaceScope(host, 'w', () => undefined);

    expect(host.attached).toEqual([]);
  });

  it('会话列表返回后立即应用，无需等待专家目录', async () => {
    const host = hostWithHistory();
    const call = host.call.bind(host);
    let finishExperts!: (value: unknown[]) => void;
    const experts = new Promise<unknown[]>((resolve) => {
      finishExperts = resolve;
    });
    host.call = (method, params) => (method === 'expert.list' ? experts : call(method, params));
    let sessionsApplied = false;
    const load = loadWorkspaceScope(host, 'w', (action) => {
      if (action.type === 'hydrate' && action.sessions !== undefined) {
        sessionsApplied = true;
      }
    });
    try {
      await waitFor(() => expect(sessionsApplied).toBe(true));
    } finally {
      finishExperts([]);
      await load;
    }
  });

  it('会话列表照常拉回来交给上层——不订不等于不显示', async () => {
    const host = hostWithHistory();
    const sessions: unknown[] = [];

    await loadWorkspaceScope(host, 'w', (action) => {
      if (action.type === 'hydrate' && action.sessions !== undefined) {
        sessions.push(...action.sessions);
      }
    });

    expect(sessions).toHaveLength(3);
  });
});

describe('当前打开的那条会话', () => {
  it('被订上——不订的话点进去是一片空白', () => {
    const host = createFakeHost();

    renderHook(() => {
      useSessionAttach(
        useMemo(() => createConversationService(host), []),
        'a',
      );
    });

    expect(host.attached).toEqual(['a']);
  });

  it('切过去的那条也订上，切回来不重复订', () => {
    const host = createFakeHost();
    const view = renderHook(
      ({ id }: { id: string | null }) => {
        useSessionAttach(
          useMemo(() => createConversationService(host), []),
          id,
        );
      },
      { initialProps: { id: 'a' as string | null } },
    );

    view.rerender({ id: 'b' });
    view.rerender({ id: 'a' });

    // 重复订会让宿主把那条会话的历史**再投影一遍**：屏幕上是一段长出两份的对话。
    expect(host.attached).toEqual(['a', 'b']);
  });

  it('还没选中任何一条时谁也不订', () => {
    const host = createFakeHost();

    renderHook(() => {
      useSessionAttach(
        useMemo(() => createConversationService(host), []),
        null,
      );
    });

    expect(host.attached).toEqual([]);
  });

  /**
   * **换了一条连接就得重订。** 订阅账本记在宿主那一侧的连接上（`ToposHost.attached`
   * 按监听器分组），断线重连之后新连接一条都没订——沿用旧账本的后果是用户眼前这条
   * 会话再也收不到帧，而屏幕上没有任何东西说得出这件事。
   */
  it('重连之后把当前这条重新订一遍', () => {
    const first = createFakeHost();
    const second = createFakeHost();
    const view = renderHook(
      ({ host }: { host: ReturnType<typeof createFakeHost> }) => {
        useSessionAttach(
          useMemo(() => createConversationService(host), [host]),
          'a',
        );
      },
      { initialProps: { host: first } },
    );

    view.rerender({ host: second });

    expect(second.attached).toEqual(['a']);
  });
});

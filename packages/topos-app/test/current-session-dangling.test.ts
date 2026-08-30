/**
 * **右侧主区不许停在一段已经不属于当前视野的对话上。**
 *
 * 两个实测到的形态，根子是同一个：`currentSessionId` 是一个**可以指空的引用**，
 * 而改动它指向的那份清单时没人管它。
 *
 *  1. **归档当前任务后，右侧仍显示这段对话。** 归档走宿主，宿主随后推一份新的会话清单
 *     （`sessions`）下来，那一条已经不在里面了——可 `currentSessionId` 原样指着它，
 *     路由也还停在 `transcript`。用户刚把它归档掉，它却还在屏幕正中。
 *  2. **切换工作区后，右侧显示的是上一个工作区的对话。** `workspace` 动作此前**只改
 *     `workspaceId`**，一个字都没动当前会话与路由。于是 A 空间的对话挂在 B 空间的界面上，
 *     而侧栏那一列任务已经换成 B 的了——同一屏里两个工作区。
 *
 * 治法不是在归档那条路上补一句，而是**把它定成一条不变量**：清单里没有它，就没有它。
 * 逐个动作去补的话，下一个会改清单的动作（清空、按空间过滤、宿主重连重推）会原样再犯一次。
 *
 * 顺带这条不变量也答了「这个工作区还没有任何对话」该显示什么：落到 `launchpad`，
 * 也就是那句「今天做点什么」。空着的转录区什么都不说，用户不知道是没有、还是没加载出来。
 */
import { describe, expect, it } from 'vitest';

import { initialState, reduceApp, type AppState, type UiSession } from '@/app-state.js';

function sessionOf(sessionId: string, workspaceId = 'ws-a'): UiSession {
  return { sessionId, workspaceId, phase: 'idle', pendingRequests: [] } as UiSession;
}

function viewing(sessionId: string, sessions: readonly UiSession[]): AppState {
  return {
    ...initialState(),
    workspaceId: 'ws-a',
    currentSessionId: sessionId,
    route: 'transcript',
    sessions,
  };
}

describe('清单里没有它，就不许还指着它', () => {
  it('归档掉当前那条之后，主区不再停在它上面', () => {
    const before = viewing('s1', [sessionOf('s1'), sessionOf('s2')]);

    const after = reduceApp(before, { type: 'sessions', sessions: [sessionOf('s2')] });

    expect(after.currentSessionId).toBeNull();
    expect(after.route).toBe('launchpad');
  });

  it('当前那条还在，就一个字都不动——刷新清单不该把人踢出正在看的对话', () => {
    const before = viewing('s1', [sessionOf('s1')]);

    const after = reduceApp(before, {
      type: 'sessions',
      sessions: [sessionOf('s1'), sessionOf('s2')],
    });

    expect(after.currentSessionId).toBe('s1');
    expect(after.route).toBe('transcript');
  });

  it('本来就没在看任何一条时，刷新清单不改路由', () => {
    const before = {
      ...initialState(),
      route: 'plugin:@topos/plugin-artifact:library' as const,
      sessions: [sessionOf('s1')],
    };

    const after = reduceApp(before, { type: 'sessions', sessions: [] });

    expect(after.currentSessionId).toBeNull();
    // 用户正在资料库里，清单变化不该把他拽走。
    expect(after.route).toBe('plugin:@topos/plugin-artifact:library');
  });

  /**
   * **只在正看着那段对话时才改路由。**
   *
   * 上面那条测不出这件事：`currentSessionId` 为空时不变量提前返回了，那一行根本没走到。
   * 这里给的是真正分岔的那个状态——**选中的会话没了，而用户此刻在资料库里**。
   * 无差别跳 `launchpad` 的实现在上一条里能全绿，在这一条会当场红。
   */
  it('人在资料库里时，当前会话没了也不许把他拽回起始页', () => {
    const before = {
      ...initialState(),
      route: 'plugin:@topos/plugin-artifact:library' as const,
      currentSessionId: 's1',
      sessions: [sessionOf('s1')],
    };

    const after = reduceApp(before, { type: 'sessions', sessions: [] });

    expect(after.currentSessionId).toBeNull();
    expect(after.route).toBe('plugin:@topos/plugin-artifact:library');
  });
});

describe('换工作区就是换视野', () => {
  it('切过去之后不再显示上一个工作区的对话', () => {
    const before = viewing('s1', [sessionOf('s1')]);

    const after = reduceApp(before, { type: 'workspace', workspaceId: 'ws-b' });

    expect(after.workspaceId).toBe('ws-b');
    expect(after.currentSessionId).toBeNull();
    expect(after.route).toBe('launchpad');
  });

  /**
   * **「落位」不是「切换」。**
   *
   * 启动时工作区从空串落到宿主给的第一个（`workspace.list` 回来之后）。这一条最初被
   * 我当成切换处理，代价是**用户一进来就被甩到起始页**——带 `route: 'plugin:@topos/plugin-artifact:library'` 启动时，
   * 启动期那次落位当场把路由改回 `launchpad`，资料库根本没机会渲染。
   * 它当时打红了四个既有的接线用例，那正是这条断言存在的理由。
   */
  it('启动期落位不算切换：路由与当前会话都不动', () => {
    const before = {
      ...initialState(),
      workspaceId: '',
      route: 'plugin:@topos/plugin-artifact:library' as const,
      currentSessionId: 's1',
      sessions: [sessionOf('s1')],
    };

    const after = reduceApp(before, { type: 'workspace', workspaceId: 'ws-a' });

    expect(after.workspaceId).toBe('ws-a');
    expect(after.route).toBe('plugin:@topos/plugin-artifact:library');
    expect(after.currentSessionId).toBe('s1');
  });

  it('切到自己身上是空操作，不该把人踢出正在看的对话', () => {
    const before = viewing('s1', [sessionOf('s1')]);

    const after = reduceApp(before, { type: 'workspace', workspaceId: 'ws-a' });

    expect(after.currentSessionId).toBe('s1');
    expect(after.route).toBe('transcript');
  });
});

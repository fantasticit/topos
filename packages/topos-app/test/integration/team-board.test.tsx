import { createConversationService } from '@/features/conversation/data/conversation-service.js';
import { createAvatarSource } from '@/platform/host/avatar-source.js';
import { useMemo } from 'react';
/**
 * **黑板是会话级的运行时产物，跟着这条会话选的团队走。**
 *
 * 此前它跟着 `teams[0]` 走——工作区里登记的**第一个**团队。用户在输入框页脚选了
 * 「乙队」，屏幕上读的却是「甲队」那块板：两块板都真实存在，都不报错，而界面上
 * 没有任何东西说得出自己读错了人。
 *
 * 另一半是**什么时候再读**。成员收场时结论由运行时追加上黑板
 * （`composition/member.ts` 的 `postToBoard`，主题就是那条工作项的标识），
 * 那条路径上**没有 `blackboard_write` 工具调用**——只认工具行的触发器因此一次都不会响，
 * 成员干完了而板上一直是空的。
 *
 * 判据落在**发出去的请求**（问的是哪个团队、带不带 `sinceSeq`）与**灌回来的状态**上，
 * 不断言文案。
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { loadWorkspaceScope } from '@/app/composition/host-commands.js';
import { emptyLive, reduceLive, type LiveAction } from '@/app/composition/live-state.js';
import { useTeamBoardRefresh } from '@/features/conversation/application/activity/use-team-board.js';
import type { TeamBoardData } from '@/features/conversation/model/activity/team-board-data.js';
import {
  type GuiRow,
  type TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';
import { TeamBoard } from '@/features/conversation/ui/activity/TeamBoard.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { resetAvatarCache } from '@/shared/lib/avatar-source.js';
import { AgentAvatarProvider } from '@/shared/ui/AgentAvatar.js';

import { createFakeHost } from '../fake-host.js';

afterEach(() => {
  cleanup();
  resetAvatarCache();
});

describe('黑板名册的专家身份', () => {
  it('成员名称与专家标识相同时，仍展示专家头像与专家名称', async () => {
    const call = vi.fn(async () => ({ mediaType: 'image/png', bytes: 'iVBORw0KGgo=' }));
    const row: GuiRow = {
      id: 'member::researcher::work-1',
      kind: 'member',
      seq: 1,
      frozen: false,
      name: 'researcher',
      expert: 'researcher',
      status: 'running',
    };
    render(
      <AgentAvatarProvider
        source={createAvatarSource({ call } as unknown as HostBridge)}
        avatars={new Map([['researcher', { id: 'research-team', path: 'avatars/researcher.png' }]])}
      >
        <TeamBoard rows={[row]} board={{ topics: [], entries: [], cursor: {} }} />
      </AgentAvatarProvider>,
    );

    await waitFor(() => {
      expect(
        document
          .querySelector('[data-member-name="researcher"] [data-agent-avatar]')
          ?.getAttribute('data-agent-avatar'),
      ).toBe('image');
    });
    expect(
      document.querySelector('[data-member-name="researcher"] [data-roster-expert]'),
    ).not.toBeNull();
  });
});

function hydrateOf(host: ReturnType<typeof createFakeHost>) {
  let state = emptyLive();
  return {
    get state() {
      return state;
    },
    dispatch(action: Parameters<typeof reduceLive>[1]) {
      state = reduceLive(state, action);
    },
    host,
  };
}

describe('黑板读的是这条会话选中的团队', () => {
  it('工作区登记了两个团队，会话选的是后一个——读的就是后一个', async () => {
    const host = hostWithTeams(['alpha', 'beta'], 'beta');

    render(
      <App
        bridge={host}
        initial={{
          ...initialState(),
          route: 'transcript',
          currentSessionId: 's1',
          workspaceId: 'w1',
        }}
      />,
    );

    await waitUntil(() => readsOf(host).length >= 1);
    expect(readsOf(host).map((call) => call.params?.team)).not.toContain('alpha');
    expect(readsOf(host).map((call) => call.params?.team)).toContain('beta');
  });

  it('这条会话不带团队时一次都不问，也不留着上一个团队的板', async () => {
    const host = createFakeHost();
    const actions: LiveAction[] = [];
    const { rerender } = render(
      <BoardRefresh
        bridge={host}
        sessionId="s1"
        workspaceId="w1"
        team="review"
        transcript={transcriptOf(writeRow('topos-tool-0'))}
        board={boardOf([{ seq: 1, by: 'lead', topic: 'scope', content: '先读', at: 1 }])}
        onAction={(action) => {
          actions.push(action);
        }}
      />,
    );
    await waitUntil(() => readsOf(host).length >= 1);
    const before = readsOf(host).length;

    await act(async () => {
      rerender(
        <BoardRefresh
          bridge={host}
          sessionId="s1"
          workspaceId="w1"
          team={null}
          transcript={transcriptOf(writeRow('topos-tool-0'))}
          board={boardOf([{ seq: 1, by: 'lead', topic: 'scope', content: '先读', at: 1 }])}
          onAction={(action) => {
            actions.push(action);
          }}
        />,
      );
    });

    expect(readsOf(host).length).toBe(before);
    // 上一个团队那块板必须被换掉：留着它，屏幕上就是别人团里的结论。
    expect(lastBoard(actions)?.entries).toEqual([]);
  });
});

describe('什么时候再读一次', () => {
  it('成员落到终态就再读一截——那条路径上根本没有写黑板的工具调用', async () => {
    const host = createFakeHost();
    const board = boardOf([{ seq: 4, by: 'lead', topic: 'scope', content: '先读', at: 4 }]);
    const { rerender } = render(
      <BoardRefresh
        bridge={host}
        sessionId="s1"
        workspaceId="w1"
        team="review"
        transcript={transcriptOf(memberRow('running'))}
        board={board}
      />,
    );
    await waitUntil(() => readsOf(host).length >= 1);
    const before = readsOf(host).length;

    rerender(
      <BoardRefresh
        bridge={host}
        sessionId="s1"
        workspaceId="w1"
        team="review"
        transcript={transcriptOf(memberRow('completed'))}
        board={board}
      />,
    );

    await waitUntil(() => readsOf(host).some((call) => call.params?.sinceSeq === 4));
    expect(readsOf(host).length).toBeGreaterThan(before);
  });

  /**
   * **团长读完黑板也得再拉一次。**
   *
   * 未读游标只在 `blackboard_read` 那一下推进（`plugin-team` 的 `tools.ts`：推进的
   * 唯一诚实时机是内容真的交到读者手上的那一刻）。触发器此前只认两类行——写黑板的
   * 工具行、落终态的成员行——而那两类是按「板上可能**多了**东西」选的；游标改变的是
   * 「板上**少了多少没看的**」，第三种变化没人认领。
   *
   * 后果：团长读完，`data-board-unread` 停在旧值，直到下次有人写板或某成员收场才跟上。
   * **D3 的整条论证「只增不减的计数器答不了『现在该做什么』，换成游标它会回落」
   * 在真实界面上恰好在该回落的那一刻不成立。**
   */
  it('团长读完黑板就再拉一截——游标只在那一下推进，未读该在那一刻回落', async () => {
    const host = createFakeHost();
    const board = boardOf([{ seq: 4, by: 'lead', topic: 'scope', content: '先读', at: 4 }]);
    const { rerender } = render(
      <BoardRefresh
        bridge={host}
        sessionId="s1"
        workspaceId="w1"
        team="review"
        transcript={transcriptOf(memberRow('running'))}
        board={board}
      />,
    );
    await waitUntil(() => readsOf(host).length >= 1);
    const before = readsOf(host).length;

    rerender(
      <BoardRefresh
        bridge={host}
        sessionId="s1"
        workspaceId="w1"
        team="review"
        transcript={transcriptOf(memberRow('running'), readRow('topos-tool-3'))}
        board={board}
      />,
    );

    await waitUntil(() => readsOf(host).some((call) => call.params?.sinceSeq === 4));
    expect(readsOf(host).length).toBeGreaterThan(before);
  });

  it('还在跑的成员不触发再读：那时候板上本来就还没有它的话', async () => {
    const host = createFakeHost();
    render(
      <BoardRefresh
        bridge={host}
        sessionId="s1"
        workspaceId="w1"
        team="review"
        transcript={transcriptOf(memberRow('running'))}
        board={boardOf([{ seq: 4, by: 'lead', topic: 'scope', content: '先读', at: 4 }])}
      />,
    );

    await waitUntil(() => readsOf(host).length >= 1);
    // 开场那一次是整块重读（不带 `sinceSeq`）；一个还在跑的成员不该再叠一次增量读。
    expect(readsOf(host).filter((call) => call.params?.sinceSeq !== undefined)).toEqual([]);
  });

  it('换会话后同 callId 的写黑板定稿仍再读', async () => {
    const host = createFakeHost();
    const board = boardOf([
      { seq: 1, by: 'lead', topic: 'scope', content: '先读', at: 1 },
      { seq: 2, by: 'lead', topic: 'risk', content: '后写', at: 2 },
    ]);
    const { rerender } = render(
      <BoardRefresh
        bridge={host}
        sessionId="s1"
        workspaceId="w1"
        team="review"
        transcript={transcriptOf(writeRow('topos-tool-0'))}
        board={board}
      />,
    );
    await waitUntil(() => readsOf(host).length >= 1);
    const before = readsOf(host).length;

    rerender(
      <BoardRefresh
        bridge={host}
        sessionId="s2"
        workspaceId="w1"
        team="review"
        transcript={transcriptOf(writeRow('topos-tool-0'))}
        board={board}
      />,
    );

    await waitUntil(() => readsOf(host).length > before);
    expect(readsOf(host).length).toBeGreaterThan(before);
  });

  /**
   * **一次读失败不许把那条触发器吃掉。**
   *
   * 增量那一支此前"先把触发器记进 `seen`、再发请求"，而 `readTeamBoard` 又把所有错误
   * 吞成一块空板——于是板一个字没变，触发器却已经消费掉了，此后除非作用域整个换过
   * 再也不会重拉。成员收场那一刻 sidecar 抖一下，这位成员的结论在这条会话里就永远
   * 不出现：屏幕上是一张「已完成」但没有留言的卡，零报错。
   */
  it('增量读失败之后还会再拉一次——那条结论不能就这么丢了', async () => {
    const host = createFakeHost();
    const inner = host.call.bind(host);
    let failures = 0;
    host.call = async (method, params) => {
      if (method === 'team.blackboard.read') {
        await inner(method, params);
        if (params?.sinceSeq === undefined) {
          // 开场那次整块读：那时这位成员还没收场，板上还没有它的话。
          return { topics: ['scope'], entries: [] };
        }
        if (failures === 0) {
          failures += 1;
          throw new Error('sidecar 抖了一下');
        }
        return {
          topics: ['wi-77ab04'],
          entries: [{ seq: 5, by: '阿岚', topic: 'wi-77ab04', content: '核完了', at: 5 }],
        };
      }
      return inner(method, params);
    };
    const board = boardOf([{ seq: 4, by: 'lead', topic: 'scope', content: '先读', at: 4 }]);
    const actions: LiveAction[] = [];
    const view = (transcript: TranscriptState) => (
      <BoardRefresh
        bridge={host}
        sessionId="s1"
        workspaceId="w1"
        team="review"
        transcript={transcript}
        board={board}
        onAction={(action) => {
          actions.push(action);
        }}
      />
    );
    const { rerender } = render(view(transcriptOf(memberRow('running'))));
    await waitUntil(() => readsOf(host).length >= 1);

    rerender(view(transcriptOf(memberRow('completed'))));
    await waitUntil(() => readsOf(host).some((call) => call.params?.sinceSeq !== undefined));
    await act(async () => undefined);

    // 又来一帧（流式输出时每条 delta 都是一次新的转录对象），这时该重试那次读。
    rerender(view(transcriptOf(memberRow('completed'))));
    await waitUntil(() => (lastBoard(actions)?.entries ?? []).some((entry) => entry.seq === 5));
    expect(lastBoard(actions)?.entries.map((entry) => entry.seq)).toContain(5);
  });

  /**
   * **重试不等于连珠炮。** 模型流式输出时每条 delta 都换一个转录对象，效应因此每秒
   * 重跑几十次；在途的那次读还没回来就再发一次，等于把宿主当鼓敲。
   */
  it('增量读还在途中时，转录再变多少次都不重复发', async () => {
    const host = createFakeHost();
    const inner = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'team.blackboard.read') {
        await inner(method, params);
        if (params?.sinceSeq !== undefined) {
          // 一直不回话——这一段正是"用户还在看着模型往下写"的那一段。
          return new Promise<never>(() => undefined);
        }
        return { topics: [], entries: [] };
      }
      return inner(method, params);
    };
    const board = boardOf([{ seq: 4, by: 'lead', topic: 'scope', content: '先读', at: 4 }]);
    const view = (transcript: TranscriptState) => (
      <BoardRefresh
        bridge={host}
        sessionId="s1"
        workspaceId="w1"
        team="review"
        transcript={transcript}
        board={board}
      />
    );
    const { rerender } = render(view(transcriptOf(memberRow('running'))));
    await waitUntil(() => readsOf(host).length >= 1);
    rerender(view(transcriptOf(memberRow('completed'))));
    await waitUntil(() => readsOf(host).some((call) => call.params?.sinceSeq !== undefined));

    for (let index = 0; index < 5; index += 1) {
      rerender(view(transcriptOf(memberRow('completed'))));
      await act(async () => undefined);
    }

    expect(readsOf(host).filter((call) => call.params?.sinceSeq !== undefined)).toHaveLength(1);
  });

  it('工作区已切走后，在途的旧读不得揉进新黑板', async () => {
    const host = createFakeHost();
    let release = (): void => undefined;
    const inner = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'team.blackboard.read') {
        await inner(method, params);
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return {
          topics: ['stale'],
          entries: [{ seq: 99, by: 'old', topic: 'stale', content: 'from-w1', at: 99 }],
        };
      }
      return inner(method, params);
    };
    const actions: LiveAction[] = [];
    const { rerender } = render(
      <BoardRefresh
        bridge={host}
        sessionId="s1"
        workspaceId="w1"
        team="review"
        transcript={transcriptOf(writeRow('topos-tool-0'))}
        board={boardOf([{ seq: 1, by: 'lead', topic: 'scope', content: '先读', at: 1 }])}
        onAction={(action) => {
          actions.push(action);
        }}
      />,
    );
    await waitUntil(() => readsOf(host).length >= 1);

    rerender(
      <BoardRefresh
        bridge={host}
        sessionId="s1"
        workspaceId="w2"
        team="review"
        transcript={transcriptOf(writeRow('topos-tool-0'))}
        board={boardOf([{ seq: 5, by: 'lead', topic: 'now', content: '新空间', at: 5 }])}
        onAction={(action) => {
          actions.push(action);
        }}
      />,
    );

    await act(async () => {
      release();
    });
    expect(
      actions.some(
        (action) =>
          action.type === 'hydrate' &&
          action.board !== undefined &&
          action.board.entries.some((entry) => entry.seq === 99),
      ),
    ).toBe(false);
  });

  /**
   * **换团队同样要作废在途的旧读**，与换工作区同一条理由。
   *
   * 上一条只动 `workspaceId`，于是作用域指纹里另外两段（会话、团队）**一条用例都没有**
   * ——把那一行改成只认工作区，本包 2275 条全绿（本轮实测出来的，不是推断）。而三段
   * 合起来才是「这块板属于谁」：团队是**会话级**的（见 `use-team-board.ts` 文件头），
   * 而团队本身决定读的是哪一块板。少了这一段，甲队那次在途的读会落进乙队的板上，
   * 而屏幕上没有任何东西说得出自己摆的是别人团里的结论。
   *
   * 判据与上一条同形（换掉之后旧读回来的那条不许进状态），因此它同时钉住两件事：
   * 指纹里有团队这一段，以及世代作废那条机制本身。
   */
  it('团队已换掉后，在途的旧读不得揉进新黑板', async () => {
    const host = createFakeHost();
    let release = (): void => undefined;
    const inner = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'team.blackboard.read') {
        await inner(method, params);
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return {
          topics: ['stale'],
          entries: [{ seq: 99, by: 'old', topic: 'stale', content: 'from-review', at: 99 }],
        };
      }
      return inner(method, params);
    };
    const actions: LiveAction[] = [];
    const view = (team: string) => (
      <BoardRefresh
        bridge={host}
        sessionId="s1"
        workspaceId="w1"
        team={team}
        transcript={transcriptOf(writeRow('topos-tool-0'))}
        board={boardOf([{ seq: 1, by: 'lead', topic: 'scope', content: '先读', at: 1 }])}
        onAction={(action) => {
          actions.push(action);
        }}
      />
    );
    const { rerender } = render(view('review'));
    await waitUntil(() => readsOf(host).length >= 1);

    rerender(view('design'));

    await act(async () => {
      release();
    });
    expect(
      actions.some(
        (action) =>
          action.type === 'hydrate' &&
          action.board !== undefined &&
          action.board.entries.some((entry) => entry.seq === 99),
      ),
    ).toBe(false);
  });
});

describe('工作区打开时只灌团队清单', () => {
  it('team.list 成功则把名字灌进 live state', async () => {
    const host = createFakeHost();
    const inner = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'team.list') {
        await inner(method, params);
        return { names: ['review', 'broken'] };
      }
      return inner(method, params);
    };
    const live = hydrateOf(host);

    await loadWorkspaceScope(host, 'w1', live.dispatch);

    expect(live.state.teams).toEqual(['review', 'broken']);
    // 板不在这里读：这一层还说不出这条会话选的是谁，猜一个就是读错人。
    expect(host.calls.some((call) => call.method === 'team.blackboard.read')).toBe(false);
  });

  it('team.list 抛错或方法不存在时团队列表是空的', async () => {
    const missing = hydrateOf(createFakeHost());
    await loadWorkspaceScope(missing.host, 'w1', missing.dispatch);
    expect(missing.state.teams).toEqual([]);

    const throwing = createFakeHost();
    const inner = throwing.call.bind(throwing);
    throwing.call = async (method, params) => {
      if (method === 'team.list') {
        throw new Error('NO_SUCH_METHOD');
      }
      return inner(method, params);
    };
    const failed = hydrateOf(throwing);
    await loadWorkspaceScope(throwing, 'w1', failed.dispatch);
    expect(failed.state.teams).toEqual([]);
  });
});

function hostWithTeams(
  names: readonly string[],
  current: string,
): ReturnType<typeof createFakeHost> {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  host.call = async (method, params) => {
    await inner(method, params);
    if (method === 'workspace.list') {
      return [{ id: 'w1', name: 'w1' }];
    }
    if (method === 'session.list') {
      return [{ sessionId: 's1', workspaceId: 'w1', phase: 'idle' }];
    }
    if (method === 'team.list') {
      return { names: [...names] };
    }
    if (method === 'team.current') {
      return { name: current };
    }
    /*
     * **`summon.current` 与 `team.current` 说的是同一件事。** 真宿主上它们读的就是
     * 同一个字段（`session-team.ts` 那份判别联合，`team.current` 只是它在旧界面上的
     * 投影），而看板现在收的是前者——界面上「这一段带着谁」只剩一份缓存了。
     * 只答后者的假宿主等于造一个真宿主上不存在的状态。
     */
    if (method === 'summon.current') {
      return { summoned: { kind: 'team', id: current } };
    }
    if (method === 'team.blackboard.read') {
      return { topics: [], entries: [] };
    }
    return inner(method, params);
  };
  return host;
}

function BoardRefresh(props: {
  bridge: ReturnType<typeof createFakeHost>;
  sessionId: string;
  workspaceId: string;
  team: string | null;
  transcript: TranscriptState;
  board: TeamBoardData;
  onAction?: (action: LiveAction) => void;
}) {
  useTeamBoardRefresh(
    useMemo(() => createConversationService(props.bridge), [props.bridge]),
    props.sessionId,
    props.transcript,
    props.team,
    props.board,
    props.workspaceId,
    props.onAction ?? (() => undefined),
  );
  return null;
}

function writeRow(callId: string): GuiRow {
  return { id: callId, kind: 'tool', name: 'blackboard_write', frozen: true, seq: 10, callId };
}

/** 读黑板那一下——**未读游标只在这里推进**，因此它也是一个触发器。 */
function readRow(callId: string): GuiRow {
  return { id: callId, kind: 'tool', name: 'blackboard_read', frozen: true, seq: 12, callId };
}

function memberRow(status: string): GuiRow {
  return {
    id: 'member::阿岚::wi-77ab04',
    kind: 'member',
    name: '阿岚',
    expert: 'researcher',
    frozen: status !== 'running',
    seq: 11,
    status,
  };
}

function transcriptOf(...rows: readonly GuiRow[]): TranscriptState {
  return { rows: [...rows], lastSeq: 11, seen: new Set<string>() };
}

function boardOf(entries: TeamBoardData['entries']): TeamBoardData {
  // 游标空着 = 一条都没读过，与这几条用例被测的东西无关。
  return { topics: [...new Set(entries.map((entry) => entry.topic))], entries, cursor: {} };
}

function lastBoard(actions: readonly LiveAction[]): TeamBoardData | undefined {
  const boards = actions.flatMap((action) =>
    action.type === 'hydrate' && action.board !== undefined ? [action.board] : [],
  );
  return boards[boards.length - 1];
}

function readsOf(host: ReturnType<typeof createFakeHost>) {
  return host.calls.filter((call) => call.method === 'team.blackboard.read');
}

async function waitUntil(predicate: () => boolean): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > 5_000) {
      throw new Error('等待条件超时');
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
}

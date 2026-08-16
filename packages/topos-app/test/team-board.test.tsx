/**
 * **连接器里的团队黑板是只读的。**
 *
 * 人不能往黑板上写——那是成员之间的共享状态，写入口只在工具面。
 * 没有团队就不占页签；有团队则按主题过滤已有条目。
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/App.js';
import { ConnectorsPane } from '@/AppPanes.js';
import { initialState } from '@/app-state.js';
import { loadWorkspaceScope } from '@/host-commands.js';
import { emptyLive, reduceLive, type LiveAction } from '@/live-state.js';
import type { TeamBoardData } from '@/TeamBoard.js';
import type { TranscriptState } from '@/transcript-model.js';
import { useTeamBoardRefresh } from '@/use-team-board.js';

import { createFakeHost } from './fake-host.js';

afterEach(() => {
  cleanup();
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

describe('连接器团队黑板', () => {
  it('无团队不占页签；有团队只读且按主题过滤', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ConnectorsPane />);
    expect(document.querySelector('[data-tab="teams"]')).toBeNull();
    rerender(
      <ConnectorsPane
        teams={['review']}
        board={{
          topics: ['scope', 'risk'],
          entries: [
            { seq: 1, by: 'lead', topic: 'scope', content: '先读', at: 1 },
            { seq: 2, by: 'lead', topic: 'risk', content: '后写', at: 2 },
          ],
        }}
      />,
    );
    await user.click(screen.getByRole('tab', { name: '团队' }));
    await user.click(document.querySelector('[data-topic="scope"]')!);
    expect(
      [...document.querySelectorAll('[data-entry-seq]')].map((node) =>
        node.getAttribute('data-entry-seq'),
      ),
    ).toEqual(['1']);
    expect(document.querySelector('[data-entry-seq="1"]')?.getAttribute('data-entry-at')).toBe('1');
    expect(document.querySelector('[data-board-write]')).toBeNull();
    expect(
      document.querySelector('#connectors textarea, [data-view="connectors"] textarea'),
    ).toBeNull();
  });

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
    expect(host.calls.some((call) => call.method === 'team.list')).toBe(true);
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

  it('当前会话 blackboard_write 定稿后按已有最大 seq 再读', async () => {
    const host = hostWithBoard();
    render(
      <App
        bridge={host}
        initial={{
          ...initialState(),
          route: 'connectors',
          currentSessionId: 's1',
          workspaceId: 'w1',
        }}
      />,
    );
    await waitUntil(() => readsOf(host).length >= 1);
    expect(document.querySelector('[data-tab="teams"]')).not.toBeNull();
    expect(readsOf(host).at(-1)?.params?.sinceSeq).toBeUndefined();

    host.emit({
      type: 'frame',
      sessionId: 's1',
      frame: {
        v: 1,
        runId: 'r1',
        seq: 10,
        ts: 10,
        kind: 'event',
        event: { type: 'tool.finished', callId: 'c1', name: 'blackboard_write', status: 'ok' },
      },
    });

    await waitUntil(() => readsOf(host).some((call) => call.params?.sinceSeq === 2));
    expect(readsOf(host).some((call) => call.params?.sinceSeq === 2)).toBe(true);
  });

  it('换会话后同 callId 的 blackboard_write 定稿仍再读', async () => {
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
        transcript={writeTranscript('topos-tool-0')}
        board={board}
      />,
    );
    await waitUntil(() => readsOf(host).some((call) => call.params?.sinceSeq === 2));
    const before = readsOf(host).length;

    rerender(
      <BoardRefresh
        bridge={host}
        sessionId="s2"
        workspaceId="w1"
        transcript={writeTranscript('topos-tool-0')}
        board={board}
      />,
    );

    await waitUntil(() => readsOf(host).length > before);
    expect(readsOf(host).length).toBeGreaterThan(before);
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
        transcript={writeTranscript('topos-tool-0')}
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
        transcript={writeTranscript('topos-tool-0')}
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
});

function hostWithBoard(): ReturnType<typeof createFakeHost> {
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
      return { names: ['review'] };
    }
    if (method === 'team.blackboard.read') {
      return {
        topics: ['scope', 'risk'],
        entries: [
          { seq: 1, by: 'lead', topic: 'scope', content: '先读', at: 1 },
          { seq: 2, by: 'lead', topic: 'risk', content: '后写', at: 2 },
        ],
      };
    }
    return inner(method, params);
  };
  return host;
}

function BoardRefresh(props: {
  bridge: ReturnType<typeof createFakeHost>;
  sessionId: string;
  workspaceId: string;
  transcript: TranscriptState;
  board: TeamBoardData;
  onAction?: (action: LiveAction) => void;
}) {
  useTeamBoardRefresh(
    props.bridge,
    props.sessionId,
    props.transcript,
    ['review'],
    props.board,
    props.workspaceId,
    props.onAction ?? (() => undefined),
  );
  return null;
}

function writeTranscript(callId: string): TranscriptState {
  return {
    rows: [
      {
        id: callId,
        kind: 'tool',
        name: 'blackboard_write',
        frozen: true,
        seq: 10,
        callId,
      },
    ],
    lastSeq: 10,
    seen: new Set([10]),
  };
}

function boardOf(entries: TeamBoardData['entries']): TeamBoardData {
  return { topics: [...new Set(entries.map((entry) => entry.topic))], entries };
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

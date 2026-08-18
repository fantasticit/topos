import { useEffect, useRef } from 'react';

import type { HostBridge } from './host-bridge.js';
import { mergeBoard, readTeamBoard } from './host-commands.js';
import type { LiveAction } from './live-state.js';
import type { TeamBoardData } from './team-board-data.js';
import type { TranscriptState } from './transcript-model.js';

/**
 * 当前会话里 `blackboard_write` 定稿后，按板上已有最大 seq 再拉一截。
 *
 * 拉数是副作用，不能进 `reduceLive`。
 *
 * `seen` 按 `sessionId:row.id` 记：core 在缺 callId 时会落到 `topos-tool-${index}`，
 * 换会话后同一 id 仍是一次新的定稿，必须再读。
 *
 * 在途请求用 workspace 世代作废：空间已经整表 hydrate 之后，旧读不得再 merge。
 */
export function useTeamBoardRefresh(
  bridge: HostBridge | undefined,
  sessionId: string | null,
  transcript: TranscriptState,
  teams: readonly string[],
  board: TeamBoardData,
  workspaceId: string,
  dispatch: (action: LiveAction) => void,
): void {
  const seen = useRef(new Set<string>());
  const boardRef = useRef(board);
  boardRef.current = board;
  const workspaceRef = useRef(workspaceId);
  const epochRef = useRef(0);
  if (workspaceRef.current !== workspaceId) {
    workspaceRef.current = workspaceId;
    epochRef.current += 1;
  }
  useEffect(() => {
    if (bridge === undefined || sessionId === null) {
      return;
    }
    const team = teams[0];
    if (team === undefined) {
      return;
    }
    const fresh = transcript.rows.filter(
      (row) =>
        row.kind === 'tool' &&
        row.name === 'blackboard_write' &&
        row.frozen === true &&
        !seen.current.has(`${sessionId}:${row.id}`),
    );
    if (fresh.length === 0) {
      return;
    }
    for (const row of fresh) {
      seen.current.add(`${sessionId}:${row.id}`);
    }
    const sinceSeq = boardRef.current.entries.reduce((max, entry) => Math.max(max, entry.seq), 0);
    const epoch = epochRef.current;
    void readTeamBoard(bridge, { team, workspaceId, sinceSeq }).then((incoming) => {
      if (epoch !== epochRef.current) {
        return;
      }
      dispatch({ type: 'hydrate', board: mergeBoard(boardRef.current, incoming) });
    });
  }, [bridge, sessionId, transcript, teams, workspaceId, dispatch]);
}

import { useEffect, useRef } from 'react';

import type { HostBridge } from './host-bridge.js';
import { mergeBoard, readTeamBoard } from './host-commands.js';
import type { LiveAction } from './live-state.js';
import type { TeamBoardData } from './TeamBoard.js';
import type { TranscriptState } from './transcript-model.js';

/**
 * 当前会话里 `blackboard_write` 定稿后，按板上已有最大 seq 再拉一截。
 *
 * 拉数是副作用，不能进 `reduceLive`。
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
        !seen.current.has(row.id),
    );
    if (fresh.length === 0) {
      return;
    }
    for (const row of fresh) {
      seen.current.add(row.id);
    }
    const sinceSeq = boardRef.current.entries.reduce((max, entry) => Math.max(max, entry.seq), 0);
    void readTeamBoard(bridge, { team, workspaceId, sinceSeq }).then((incoming) => {
      dispatch({ type: 'hydrate', board: mergeBoard(boardRef.current, incoming) });
    });
  }, [bridge, sessionId, transcript, teams, workspaceId, dispatch]);
}

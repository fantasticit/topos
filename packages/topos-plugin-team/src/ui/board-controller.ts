import type { UiControlProxy } from '@topos/ui-extension';
import { emptyBoard, type BoardEntry, type TeamBoardData } from './team-board-data.js';

function parseBoard(raw: unknown): TeamBoardData {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('团队记录返回了无法识别的数据。请重新连接后重试。');
  }
  const value = raw as Record<string, unknown>;
  const entries = Array.isArray(value.entries)
    ? value.entries.filter((item: unknown): item is BoardEntry => {
        if (typeof item !== 'object' || item === null) {
          return false;
        }
        const row = item as Record<string, unknown>;
        return (
          typeof row.seq === 'number' &&
          typeof row.by === 'string' &&
          typeof row.topic === 'string' &&
          typeof row.content === 'string' &&
          typeof row.at === 'number'
        );
      })
    : [];
  return {
    topics: Array.isArray(value.topics)
      ? value.topics.filter((item): item is string => typeof item === 'string')
      : [],
    entries,
  };
}

export function createBoardController(control: UiControlProxy | undefined) {
  let board = emptyBoard();
  let scope:
    | {
        workspaceId: string;
        sessionId: string;
        revision: number;
        pending?: Promise<void> | undefined;
      }
    | undefined;
  let generation = 0;
  let disposed = false;
  const listeners = new Set<() => void>();
  const publish = (next: TeamBoardData) => {
    board = next;
    for (const listener of listeners) {
      listener();
    }
  };
  const refresh = (): Promise<void> => {
    if (disposed || scope === undefined || control === undefined) {
      return Promise.resolve();
    }
    const selected = scope;
    selected.revision += 1;
    if (selected.pending !== undefined) {
      return selected.pending;
    }
    const current = generation;
    selected.pending = (async () => {
      let revision: number;
      do {
        revision = selected.revision;
        const raw = await control.call('@topos/plugin-team.board-read', {
          workspaceId: selected.workspaceId,
          sessionId: selected.sessionId,
        });
        if (!disposed && current === generation && revision === selected.revision) {
          publish(parseBoard(raw));
        }
      } while (!disposed && current === generation && revision !== selected.revision);
    })().finally(() => {
      selected.pending = undefined;
    });
    return selected.pending;
  };
  return {
    snapshot: () => board,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async setScope(workspaceId: string, sessionId: string): Promise<void> {
      if (disposed) {
        return;
      }
      generation += 1;
      scope =
        workspaceId === '' || sessionId === ''
          ? undefined
          : { workspaceId, sessionId, revision: 0 };
      publish(emptyBoard());
      await refresh();
    },
    refresh,
    dispose() {
      disposed = true;
      generation += 1;
      listeners.clear();
    },
  };
}

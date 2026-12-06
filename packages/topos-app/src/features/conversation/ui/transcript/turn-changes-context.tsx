/**
 * 本轮改动卡（U07）从哪里取数据。
 *
 * 一条会话一份摘要列表（哪几轮有改动），每张卡再按需取自己那一轮的改前改后。列表在会话
 * 回到空闲、或又有一轮收场时重取一次：宿主在报空闲 / 发结束帧之前就已把这一轮落了盘。
 * 不在任务会话里（没有会话或没有后台连接）时不给端口——卡片一张都不摆。
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import {
  summariesOf,
  type TurnChangeSummary,
  type TurnChangeView,
} from '@/features/conversation/model/turn-changes.js';
import { carriesSettlement } from '@/features/conversation/model/transcript/transcript-groups.js';
import { useTaskRuntime } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import { useTaskSession } from '@/features/conversation/ui/tasks/task-session-context.js';

export type TurnChangeAction = 'get' | 'revert' | 'reapply';

export interface TurnChangesPort {
  readonly summaries: ReadonlyMap<string, TurnChangeSummary>;
  call(action: TurnChangeAction, runId: string): Promise<TurnChangeView>;
  /** 撤销 / 重新应用之后让列表跟上（摘要里的状态随之变）。 */
  refresh(): void;
}

const Context = createContext<TurnChangesPort | undefined>(undefined);

const METHODS: Record<TurnChangeAction, string> = {
  get: 'session.changes.get',
  revert: 'session.changes.revert',
  reapply: 'session.changes.reapply',
};

export function TurnChangesProvider(props: { readonly children: ReactNode }) {
  const { bridge } = useTaskRuntime();
  const session = useTaskSession();
  const workspaceId = session?.ref.workspaceId;
  const sessionId = session?.ref.sessionId;
  const settledCount = session?.rows.filter(carriesSettlement).length ?? 0;
  const idle = session?.phase === 'idle';
  const [summaries, setSummaries] = useState<ReadonlyMap<string, TurnChangeSummary>>(new Map());
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    setSummaries(new Map());
  }, [workspaceId, sessionId]);
  useEffect(() => {
    if (bridge === undefined || !workspaceId || !sessionId) {
      return undefined;
    }
    let active = true;
    void bridge.call('session.changes.list', { workspaceId, sessionId }).then(
      (raw) => {
        if (active) {
          setSummaries(new Map(summariesOf(raw).map((turn) => [turn.runId, turn])));
        }
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [bridge, workspaceId, sessionId, settledCount, idle, generation]);
  const call = useCallback(
    async (action: TurnChangeAction, runId: string) => {
      if (bridge === undefined || !workspaceId || !sessionId) {
        throw new Error('后台服务尚未连接。请恢复连接后重试。');
      }
      return (await bridge.call(METHODS[action], {
        workspaceId,
        sessionId,
        runId,
      })) as TurnChangeView;
    },
    [bridge, workspaceId, sessionId],
  );
  const refresh = useCallback(() => setGeneration((value) => value + 1), []);
  const port = useMemo(
    () => (bridge === undefined || !sessionId ? undefined : { summaries, call, refresh }),
    [bridge, sessionId, summaries, call, refresh],
  );
  return <Context.Provider value={port}>{props.children}</Context.Provider>;
}

export function useTurnChanges(): TurnChangesPort | undefined {
  return useContext(Context);
}

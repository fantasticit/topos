import { useEffect, useRef, useState } from 'react';

import { isMutedNotice, type UiSession } from '@/features/conversation/model/index.js';
import { readSessionReplay } from '@/features/diagnostics/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { SessionReplayRun } from '@topos/core/observability';

function hasVisibleOutput(run: SessionReplayRun): boolean {
  return run.entries.some(
    (entry) =>
      (entry.kind === 'assistant' &&
        ((entry.text ?? '').trim() !== '' || entry.toolCalls.length > 0)) ||
      (entry.kind === 'notice' && !isMutedNotice(entry.code)),
  );
}

/**
 * 从会话记账中取回历史运行的标识与真实墙钟。
 *
 * 转录回放只是把消息日志现投影成帧，它的收场帧把 `wallMs` 写成 0；
 * 真数字一直记在 `run.settled.usage.wallMs`，`session.replay` 已按运行折好。
 * 运行标识用于把资料库中的产物重新归入原助手轮次；老日志没有运行记账时
 * 保留 `undefined`，界面既不编造耗时，也不把无法确认归属的产物挂错轮次。
 */
export interface HistoricalRun {
  readonly runId?: string | undefined;
  readonly status?: SessionReplayRun['status'];
  readonly durationMs?: number | undefined;
  readonly finishedAt?: number | undefined;
}

const NO_HISTORICAL_RUNS: readonly HistoricalRun[] = [];

export function useHistoryRuns(
  bridge: HostBridge | undefined,
  sessionId: string | null,
  workspaceId: string,
  phase?: UiSession['phase'],
): { readonly runs: readonly HistoricalRun[]; readonly ready: boolean } {
  const [snapshot, setSnapshot] = useState<{
    bridge: HostBridge;
    scopes: ReadonlyMap<string, readonly HistoricalRun[]>;
  }>();
  const lastScope = useRef<{
    bridge: HostBridge | undefined;
    sessionId: string | null;
    workspaceId: string;
  }>(undefined);
  const hasLoaded = useRef(false);
  const settled = phase === 'idle';
  const scopeKey = JSON.stringify([workspaceId, sessionId]);

  useEffect(() => {
    let active = true;
    const sameScope =
      lastScope.current?.bridge === bridge &&
      lastScope.current?.sessionId === sessionId &&
      lastScope.current?.workspaceId === workspaceId;
    lastScope.current = { bridge, sessionId, workspaceId };
    if (!sameScope) {
      hasLoaded.current = false;
    }
    if (bridge === undefined || sessionId === null || sessionId === '') {
      return () => {
        active = false;
      };
    }
    // 同一会话开始新运行时，保留已有结算结果；只在首次打开及运行结束后重读。
    if (sameScope && !settled && hasLoaded.current) {
      return () => {
        active = false;
      };
    }
    const publish = (runs: readonly HistoricalRun[]) => {
      setSnapshot((previous) => ({
        bridge,
        scopes: new Map(previous?.bridge === bridge ? previous.scopes : []).set(scopeKey, runs),
      }));
    };
    void readSessionReplay(bridge, {
      sessionId,
      ...(workspaceId === '' ? {} : { workspaceId }),
    })
      .then((replay) => {
        if (active) {
          hasLoaded.current = true;
          publish(replay.runs.filter(hasVisibleOutput).map(historicalRunOf));
        }
      })
      .catch(() => {
        // 读取失败也完成首次等待；已有快照继续保留，不把未知结局当作成功。
        if (active) {
          setSnapshot((previous) =>
            previous?.bridge === bridge && previous.scopes.has(scopeKey)
              ? previous
              : {
                  bridge,
                  scopes: new Map(previous?.bridge === bridge ? previous.scopes : []).set(
                    scopeKey,
                    NO_HISTORICAL_RUNS,
                  ),
                },
          );
        }
      });
    return () => {
      active = false;
    };
  }, [bridge, sessionId, workspaceId, settled, scopeKey]);

  const runs = snapshot?.bridge === bridge ? snapshot?.scopes.get(scopeKey) : undefined;
  return {
    runs: runs ?? NO_HISTORICAL_RUNS,
    ready: bridge === undefined || sessionId === null || sessionId === '' || runs !== undefined,
  };
}

function historicalRunOf(run: SessionReplayRun): HistoricalRun {
  return {
    ...(run.runId === undefined ? {} : { runId: run.runId }),
    ...(run.status === undefined ? {} : { status: run.status }),
    ...(run.durationMs === undefined ? {} : { durationMs: run.durationMs }),
    ...(run.endedAt === undefined ? {} : { finishedAt: run.endedAt }),
  };
}

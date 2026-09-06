import { useEffect, useState } from 'react';

import { isMutedNotice } from '@/features/conversation/model/index.js';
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
  readonly durationMs?: number | undefined;
  readonly finishedAt?: number | undefined;
}

export function useHistoryRuns(
  bridge: HostBridge | undefined,
  sessionId: string | null,
  workspaceId: string,
): readonly HistoricalRun[] {
  const [runs, setRuns] = useState<readonly HistoricalRun[]>([]);

  useEffect(() => {
    let active = true;
    setRuns([]);
    if (bridge === undefined || sessionId === null || sessionId === '') {
      return () => {
        active = false;
      };
    }
    void readSessionReplay(bridge, {
      sessionId,
      ...(workspaceId === '' ? {} : { workspaceId }),
    })
      .then((replay) => {
        if (active) {
          setRuns(
            replay.runs.filter(hasVisibleOutput).map((run) => ({
              ...(run.runId === undefined ? {} : { runId: run.runId }),
              ...(run.durationMs === undefined ? {} : { durationMs: run.durationMs }),
              ...(run.endedAt === undefined ? {} : { finishedAt: run.endedAt }),
            })),
          );
        }
      })
      .catch(() => {
        // 老宿主没有可观测端点时安全降级：缺席不是 0，也不打断对话。
      });
    return () => {
      active = false;
    };
  }, [bridge, sessionId, workspaceId]);

  return runs;
}

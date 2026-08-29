import { useEffect, useState } from 'react';

import type { HostBridge } from './host-bridge.js';
import { readSessionReplay } from './observability-commands.js';
import { isMutedNotice } from './notice-fields.js';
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
 * 从会话记账中取回历史运行的真实墙钟。
 *
 * 转录回放只是把消息日志现投影成帧，它的收场帧把 `wallMs` 写成 0；
 * 真数字一直记在 `run.settled.usage.wallMs`，`session.replay` 已按运行折好。
 * 老日志没有运行记账时保留 `undefined`，界面不编造耗时。
 */
export function useHistoryDurations(
  bridge: HostBridge | undefined,
  sessionId: string | null,
  workspaceId: string,
): readonly (number | undefined)[] {
  const [durations, setDurations] = useState<readonly (number | undefined)[]>([]);

  useEffect(() => {
    let active = true;
    setDurations([]);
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
          setDurations(replay.runs.filter(hasVisibleOutput).map((run) => run.durationMs));
        }
      })
      .catch(() => {
        // 老宿主没有可观测端点时安全降级：缺席不是 0，也不打断对话。
      });
    return () => {
      active = false;
    };
  }, [bridge, sessionId, workspaceId]);

  return durations;
}

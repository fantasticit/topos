import type { BriefingState } from './briefing-types.js';
import { briefingSource, briefingResult } from './briefing-response.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { HostBridge } from '@/platform/host/host-bridge.js';
export function useBriefing(bridge: HostBridge | undefined, workspaceId: string) {
  const [state, setState] = useState<BriefingState>({ scope: workspaceId, loading: false });
  const revision = useRef(0);
  const inflight = useRef<string | undefined>(undefined);
  const invalidate = useCallback(() => {
    revision.current += 1;
  }, []);
  const refresh = useCallback(async () => {
    if (!bridge || !workspaceId) {
      return;
    }
    const version = ++revision.current;
    cancelRequest(bridge, workspaceId, inflight.current);
    setState((old) => ({
      ...(old.scope === workspaceId ? old : {}),
      scope: workspaceId,
      loading: true,
      error: undefined,
    }));
    try {
      const source = briefingSource(
        await bridge.call('briefing.read', { workspaceId }),
        workspaceId,
      );
      if (version !== revision.current) {
        return;
      }
      setState({
        scope: workspaceId,
        source,
        ...(source.previous ? { result: source.previous } : {}),
        loading: false,
      });
      if (!source.modelReady || !source.items.length || (source.previous && !source.stale)) {
        return;
      }
      const requestId = crypto.randomUUID();
      inflight.current = requestId;
      setState((old) => ({ ...old, loading: true }));
      const result = briefingResult(
        await bridge.call('briefing.generate', {
          workspaceId,
          requestId,
        }),
        workspaceId,
      );
      if (version === revision.current) {
        setState({
          scope: workspaceId,
          source: { ...source, stale: false },
          result,
          loading: false,
        });
      }
    } catch (reason) {
      if (version === revision.current) {
        setState((old) => ({
          ...old,
          loading: false,
          error:
            reason instanceof Error ? reason.message : '简报暂时无法生成，请重试或查看原记录。',
        }));
      }
    }
  }, [bridge, workspaceId]);
  useEffect(() => {
    void refresh();
    const unsubscribe = bridge?.subscribe((event) => {
      if (['status', 'catalog', 'task.history.changed', 'pending'].includes(event.type)) {
        void refresh();
      }
    });
    return () => {
      invalidate();
      unsubscribe?.();
      cancelRequest(bridge, workspaceId, inflight.current);
      inflight.current = undefined;
    };
  }, [bridge, workspaceId, refresh, invalidate]);
  const acknowledge = async () => {
    if (!state.source) {
      return;
    }
    try {
      await bridge?.call('briefing.acknowledge', { workspaceId, revision: state.source.revision });
      await refresh();
    } catch (reason) {
      setState((old) => ({
        ...old,
        error: reason instanceof Error ? reason.message : '已阅状态未保存，请重试。',
      }));
    }
  };

  return {
    ...(state.scope === workspaceId ? state : { scope: workspaceId, loading: false }),
    refresh,
    acknowledge,
  };
}

function cancelRequest(
  bridge: HostBridge | undefined,
  workspaceId: string,
  requestId: string | undefined,
) {
  if (requestId) {
    void bridge?.call('briefing.cancel', { workspaceId, requestId }).catch(() => undefined);
  }
}

/**
 * 恢复行要的那份结论（P1-f）：按**引擎**取已落盘的检查结论。模型优先会话没有用户配置的档案，
 * 结论落在引擎的合成档案名下（`engineCheckProfile`）；读不出或引擎不认识就没有结论可说。
 */
import { useEffect, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { engineCheckProfile, externalEngineOf } from '../../engine/engines.js';
import { createLocalEnginesPort, LOCAL_ENGINES_TASKS_TOPIC } from '../data/port.js';
import type { ExternalAgentCatalog, ExternalProfile, UsageLimit } from '../model/types.js';

/** 窗口回到前台、恢复联网、本插件的任务变化主题失效时都重读一次。 */
function useCatalogRefresh(client: PluginSurfaceClient, refresh: () => void) {
  useEffect(() => {
    const visible = () => {
      if (document.visibilityState === 'visible') {
        refresh();
      }
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', visible);
    const unwatch = client.subscribe(LOCAL_ENGINES_TASKS_TOPIC, refresh, refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', visible);
      unwatch();
    };
  }, [client, refresh]);
}

export function useGrantCatalog(client: PluginSurfaceClient, engineId: string | undefined) {
  const [catalog, setCatalog] = useState<ExternalAgentCatalog>();
  const [limit, setLimit] = useState<UsageLimit>();
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [pulse, setPulse] = useState(0);
  const engine = engineId === undefined ? undefined : externalEngineOf(engineId);
  useEffect(() => {
    if (engine === undefined) {
      return;
    }
    let live = true;
    setStatus('loading');
    const port = createLocalEnginesPort(client);
    // 用量上限登记与目录同一节拍重读；读不到当作没有。
    void Promise.all([port.list(), port.usageLimit?.(engine.id).catch(() => undefined)]).then(
      ([next, nextLimit]) => {
        if (live) {
          setCatalog(next);
          setLimit(nextLimit);
          setStatus('ready');
        }
      },
      () => {
        if (live) {
          setStatus('failed');
        }
      },
    );
    return () => {
      live = false;
    };
  }, [client, engine, pulse]);
  const [refresh] = useState(() => () => setPulse((value) => value + 1));
  useCatalogRefresh(client, refresh);
  const profile: ExternalProfile | undefined =
    engine === undefined ? undefined : engineCheckProfile(engine);
  const check =
    profile === undefined ? undefined : catalog?.checks.find((one) => one.profileId === profile.id);
  return {
    status,
    problem: status === 'failed' ? 'read-failed' : undefined,
    profile,
    check,
    limit,
    retry: refresh,
  };
}

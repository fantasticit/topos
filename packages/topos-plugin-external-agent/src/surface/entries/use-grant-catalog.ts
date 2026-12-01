import { useEffect, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { createExternalAgentPort } from '../data/port.js';
import type { ExternalAgentCatalog } from '../model/types.js';

export function useGrantCatalog(client: PluginSurfaceClient, recipientId: string | undefined) {
  const [catalog, setCatalog] = useState<ExternalAgentCatalog>();
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [errorCode, setErrorCode] = useState<string>();
  const [pulse, setPulse] = useState(0);
  useEffect(() => {
    if (recipientId === undefined) {
      return;
    }
    let live = true;
    setStatus('loading');
    setErrorCode(undefined);
    void createExternalAgentPort(client)
      .list()
      .then(
        (next) => {
          if (live) {
            setCatalog(next);
            setStatus('ready');
          }
        },
        (error: unknown) => {
          if (!live) {
            return;
          }
          const code = (error as { code?: unknown } | null)?.code;
          setErrorCode(
            typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/u.test(code)
              ? code
              : 'CONFIG_READ_FAILED',
          );
          setStatus('failed');
        },
      );
    return () => {
      live = false;
    };
  }, [client, recipientId, pulse]);
  useEffect(() => {
    const refresh = () => setPulse((value) => value + 1);
    const visible = () => {
      if (document.visibilityState === 'visible') {
        refresh();
      }
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', visible);
    const unwatch = client.subscribe('external-agent.monitor.changed', refresh, refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', visible);
      unwatch();
    };
  }, [client]);
  const profile = catalog?.profiles.find((one) => one.id === recipientId);
  let problem: string | undefined;
  if (status === 'failed') {
    problem = 'read-failed';
  }
  if (status === 'ready' && profile === undefined) {
    problem = 'profile-missing';
  }
  if (status === 'ready' && profile !== undefined && !profile.enabled) {
    problem = 'profile-disabled';
  }
  // 收件人那份已落盘的检查结论：授权行据它给出对应的恢复动作。
  const check = catalog?.checks.find((one) => one.profileId === recipientId);
  return {
    status,
    problem,
    errorCode,
    profile,
    check,
    retry: () => setPulse((value) => value + 1),
  };
}

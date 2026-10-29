import { useEffect, useRef, useState } from 'react';

const MAX_RETAINED_ROUTES = 4;
// 隐藏页面最多保留四分钟；计时从切走开始，避免长时间停留后立即卸载。
const RETENTION_MS = 4 * 60 * 1_000;

interface RetainedRoute {
  readonly key: string;
  readonly expiresAt: number;
  readonly generation: number;
}

/** 只保留访问过的路由；当前路由在首次渲染时就能挂载。 */
export function useRouteSurfaceCache(activeKey: string | undefined, availableKeys: string) {
  const [entries, setEntries] = useState<readonly RetainedRoute[]>([]);
  const lastActive = useRef(activeKey);
  const available = new Set(availableKeys.split('\n'));
  const now = Date.now();
  const current = entries.find((entry) => entry.key === activeKey);
  const activeGeneration =
    current !== undefined && current.expiresAt <= now && lastActive.current !== activeKey
      ? current.generation + 1
      : (current?.generation ?? 0);
  const retained = new Map(
    entries
      .filter(
        (entry) =>
          available.has(entry.key) && (entry.expiresAt > now || entry.key === lastActive.current),
      )
      .map((entry) => [entry.key, entry.generation]),
  );
  if (activeKey !== undefined) {
    retained.set(activeKey, activeGeneration);
  }

  useEffect(() => {
    const sameActive = lastActive.current === activeKey;
    const previousActive = lastActive.current;
    lastActive.current = activeKey;
    const nextAvailable = new Set(availableKeys.split('\n'));
    setEntries((previous) => {
      const time = Date.now();
      const existing = previous.find((entry) => entry.key === activeKey);
      const valid = previous
        .filter(
          (entry) =>
            entry.key !== activeKey &&
            nextAvailable.has(entry.key) &&
            (entry.expiresAt > time || entry.key === previousActive),
        )
        .map((entry) =>
          entry.key === previousActive ? { ...entry, expiresAt: time + RETENTION_MS } : entry,
        );
      if (activeKey === undefined) {
        return valid;
      }
      const active =
        existing !== undefined && (existing.expiresAt > time || sameActive)
          ? existing
          : {
              key: activeKey,
              expiresAt: time + RETENTION_MS,
              generation: (existing?.generation ?? -1) + 1,
            };
      return [...valid, active].slice(-MAX_RETAINED_ROUTES);
    });
  }, [activeKey, availableKeys]);

  useEffect(() => {
    const nextExpiry = Math.min(
      ...entries.filter((entry) => entry.key !== activeKey).map((entry) => entry.expiresAt),
    );
    if (!Number.isFinite(nextExpiry)) {
      return;
    }
    const timer = window.setTimeout(
      () => {
        setEntries((previous) =>
          previous.filter((entry) => entry.key === activeKey || entry.expiresAt > Date.now()),
        );
      },
      Math.max(0, nextExpiry - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [activeKey, entries]);

  return retained;
}

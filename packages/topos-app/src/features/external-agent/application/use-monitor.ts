import { useEffect, useRef, useState } from 'react';
import type { ExternalAgentPort } from '../model/types.js';
import {
  mergeMonitorItems,
  type MonitorItem,
  type MonitorSnapshot,
  type MonitorQuery,
} from '../model/monitor.js';

export function useMonitor(port: ExternalAgentPort) {
  const [items, setItems] = useState<readonly MonitorItem[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(Boolean(port.monitor) && port.connected?.() !== false);
  const [nextCursor, setNextCursor] = useState<string>();
  const [updatedAt, setUpdatedAt] = useState<number>();
  const request = useRef<(page?: boolean) => void>(() => {});
  useEffect(() => {
    let active = true;
    let running = false;
    let again = false;
    let current: MonitorSnapshot | undefined;
    let cursor: string | undefined;
    setItems([]);
    setNextCursor(undefined);
    setUpdatedAt(undefined);
    setError('');
    setLoading(Boolean(port.monitor) && port.connected?.() !== false);
    const refresh = async (page = false) => {
      if (!active || !port.monitor || port.connected?.() === false) {
        return;
      }
      if (running) {
        again = true;
        return;
      }
      running = true;
      setLoading(true);
      try {
        let query: MonitorQuery = current ? { epoch: current.epoch, after: current.version } : {};
        if (page && cursor && current) {
          query = { epoch: current.epoch, cursor };
        }
        const snapshot = await port.monitor(query);
        if (!active) {
          return;
        }
        current =
          page && !snapshot.reset && current ? { ...snapshot, version: current.version } : snapshot;
        if (snapshot.reset || page) {
          cursor = snapshot.nextCursor;
        }
        setNextCursor(cursor);
        setItems((previous) => mergeMonitorItems(previous, snapshot));
        setUpdatedAt(Date.now());
        setError('');
      } catch (failure) {
        if (active) {
          setError(String(failure));
        }
      } finally {
        running = false;
        if (active) {
          setLoading(false);
        }
        if (active && again) {
          again = false;
          void refresh();
        }
      }
    };
    request.current = (page) => {
      void refresh(page);
    };
    void refresh();
    const unsubscribe = port.watchWorkspace?.(
      () => void refresh(),
      () => {
        if (active) {
          setError('与后台服务的连接已断开，当前显示最后一次收到的数据。');
        }
      },
    );
    const timer = setInterval(() => {
      void refresh();
    }, 5000);
    return () => {
      active = false;
      clearInterval(timer);
      unsubscribe?.();
    };
  }, [port]);
  return {
    items,
    error,
    loading,
    nextCursor,
    updatedAt,
    refresh: () => request.current(),
    loadMore: () => request.current(true),
  };
}

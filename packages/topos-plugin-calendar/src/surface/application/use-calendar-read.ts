import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type { HostBridge } from '@topos/ui/rpc.js';
import { calendarItems } from '../data/calendar-response.js';
import type { CalendarItem } from '../model/calendar.js';

/** 排除迟到快照；后台轮询与用户请求不争抢反馈。 */
export function useCalendarRead(
  bridge: HostBridge | undefined,
  setEditing: Dispatch<SetStateAction<CalendarItem | null | undefined>>,
) {
  const [items, setItems] = useState<CalendarItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const readRevision = useRef(0);
  const activeRead = useRef<number | undefined>(undefined);
  const [error, setError] = useState('');
  const refresh = useCallback(
    async (resetEditor = false, background = false) => {
      if (bridge === undefined || (background && activeRead.current !== undefined)) {
        return;
      }
      const revision = ++readRevision.current;
      activeRead.current = revision;
      try {
        const result = calendarItems(await bridge.call('calendar.list'));
        if (revision !== readRevision.current) {
          return;
        }
        setItems(result);
        setLoaded(true);
        if (resetEditor) {
          setEditing((current) =>
            current == null ? current : result.find((one) => one.id === current.id),
          );
        }
      } catch (cause) {
        if (revision === readRevision.current) {
          throw cause;
        }
      } finally {
        if (revision === readRevision.current) {
          activeRead.current = undefined;
          setLoading(false);
        }
      }
    },
    [bridge, setEditing],
  );
  const manualRead = useRef(false);
  useEffect(() => {
    let active = true;
    const load = (background: boolean) => {
      if (manualRead.current || !active) {
        return;
      }
      void refresh(false, background).catch(() => {
        if (active) {
          setError('无法读取日历，请检查服务连接后刷新。');
        }
      });
    };
    if (bridge === undefined) {
      setLoading(false);
      return;
    }
    load(false);
    const timer = window.setInterval(() => load(true), 30000);
    return () => {
      active = false;
      readRevision.current += 1;
      activeRead.current = undefined;
      window.clearInterval(timer);
    };
  }, [bridge, refresh]);
  const reload = async (resetEditor = false) => {
    if (manualRead.current || bridge === undefined) {
      return;
    }
    manualRead.current = true;
    setLoading(true);
    setError('');
    try {
      await refresh(resetEditor);
    } catch {
      setError('无法读取日历，请检查服务连接后刷新。');
    } finally {
      manualRead.current = false;
      setLoading(false);
    }
  };
  return {
    items,
    loaded,
    firstRead: !loaded && loading,
    loading,
    error,
    setError,
    refresh,
    reload,
  };
}

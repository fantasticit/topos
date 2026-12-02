import { useCallback, useEffect, useRef, useState } from 'react';
import { contentWindow } from '@/platform/desktop/desktop-system.js';
import type { NativeCall } from '../model/native-port.js';
import {
  MONITOR_SURFACE,
  moveSurface,
  synchronizeMonitor,
  type SurfaceLease,
} from '../application/surface-ownership.js';

async function revealMonitor(lease: SurfaceLease | null, report: (message: string) => void) {
  if (!lease) {
    return;
  }
  try {
    await contentWindow.reveal(lease.windowId);
  } catch {
    report('内容窗口暂不可显示，请恢复连接后重试。');
  }
}

async function monitorDestination(call: NativeCall, detached: boolean) {
  if (!detached) {
    return undefined;
  }
  const state = (await call('desktop.lifecycle.inspect')) as {
    windows: { kind: string; windowId: string }[];
  };
  const id = state.windows.find((entry) => entry.kind === 'main')?.windowId;
  if (!id) {
    throw new Error('主窗口不可用。');
  }
  return id;
}

/** 只移动公开的只读工作面。草稿编辑面未声明承载协议时不提供移窗。 */
export function useMonitorOwnership(call: NativeCall, detached: boolean) {
  const [lease, setLease] = useState<SurfaceLease | null>(null);
  const [windowId, setWindowId] = useState('');
  const [observed, setObserved] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef(true);
  const leaseEpoch = useRef(0);
  const connection = useRef(call);
  connection.current = call;
  const native = contentWindow.available();
  const refresh = useCallback(async () => {
    const epoch = leaseEpoch.current;
    if (!native) {
      return;
    }
    const identity = await contentWindow.identity();
    if (!identity) {
      return;
    }
    const id = identity.windowId;
    const initial = (await call('desktop.surfaces.read')) as { leases: SurfaceLease[] };
    if (active.current && connection.current === call && epoch === leaseEpoch.current) {
      setWindowId(id);
      setObserved(true);
      setLease(initial.leases.find((item) => item.surfaceRef === MONITOR_SURFACE) ?? null);
    }
    const result = await synchronizeMonitor(call, contentWindow, detached);
    if (active.current && connection.current === call && epoch === leaseEpoch.current) {
      setWindowId(result.id);
      setLease(result.lease);
      setError('');
    }
    if (detached && result.accepted && active.current && connection.current === call) {
      await contentWindow.show();
    }
  }, [call, detached, native]);
  useEffect(() => {
    active.current = true;
    let running = false;
    const tick = () => {
      if (running) {
        return;
      }
      running = true;
      void refresh()
        .catch(() => {
          if (active.current && connection.current === call) {
            setError('窗口交接尚未就绪，请保存未完成的内容并重试。');
          }
        })
        .finally(() => {
          running = false;
        });
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => {
      active.current = false;
      window.clearInterval(timer);
    };
  }, [refresh, call]);
  const move = async () => {
    if (!lease || busy) {
      return;
    }
    setBusy(true);
    leaseEpoch.current++;
    setError('');
    try {
      const target = await monitorDestination(call, detached);
      await moveSurface(call, contentWindow, lease, target);
      await refresh();
    } catch {
      setError('内容未能移窗，原窗口继续保留。请确认连接与未保存内容后重试。');
    } finally {
      if (active.current) {
        setBusy(false);
      }
    }
  };
  return {
    native,
    busy,
    error,
    move,
    reveal: () => revealMonitor(lease, setError),
    canMove: Boolean(lease && lease.windowId === windowId && !lease.moving),
    owns:
      !native ||
      (!busy &&
        observed &&
        ((!lease && !detached) || (lease?.windowId === windowId && !lease?.moving))),
    moving: Boolean(lease?.moving),
  };
}

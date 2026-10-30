import { useEffect, useMemo, useRef, useState } from 'react';

import type { PluginSurfaceBridge } from './plugin-surface-host-types.js';
import type { SurfaceFailureReason } from './plugin-surface-load.js';
import {
  pluginSurfaceUrl,
  surfaceSessionOf,
  type SurfaceSession,
} from './plugin-surface-session.js';
import {
  closeSurfaceSession,
  createSurfaceSessionLease,
  type SurfaceSessionLease,
} from './plugin-surface-token.js';
import { useSurfaceRetentionRegistry, type SurfaceRetentionRegistry } from './surface-retention.js';

const DISCONNECTED = '与后台服务的连接已中断，请在连接恢复后重试。';

type Ref<T> = { current: T };

/**
 * 承载器的会话一段（design「续期调度」「断连与重连」）。
 *
 * - 签发一次，之后**同一枚凭证**由租约在到期前续期，可见与隐藏都续；卸载、换代、失败时吊销。
 * - 断连（桥为空）时**保留会话**，承载器据 `connected=false` 冻结界面；重连后先经新桥续期：
 *   成功即换绑到新桥，不重开；被拒或 `previewOrigin` 变了才作废。
 * - 作废（续期被拒、宿主换了进程、隐藏期间处于失败态）后：可见的立即重开，隐藏的等下次显示再开。
 *
 * 界面端口与平台请求经返回的 `bridge`（一个身份稳定的转发桥）发出，它总是转给当前已确认的那条
 * 桥；换绑因此不需要重建端口，也不重新挂载嵌入模块。
 */
export function useSurfaceSession(input: {
  readonly active: boolean;
  readonly visible: boolean;
  readonly bridge: PluginSurfaceBridge | undefined;
  readonly surface: { readonly pluginId: string; readonly id: string };
  /** 每换一次会话（含首次）在签发前调用，用来清掉上一次会话的就绪状态。 */
  readonly onReset: () => void;
}) {
  const { active, visible, bridge, surface } = input;
  const reset = useRef(input.onReset);
  reset.current = input.onReset;
  const latestBridge = useRef(bridge);
  latestBridge.current = bridge;
  const visibleNow = useRef(visible);
  visibleNow.current = visible;
  const [session, setSession] = useState<SurfaceSession | null>(null);
  const [bound, setBound] = useState<PluginSurfaceBridge | undefined>(undefined);
  const boundRef = useRef(bound);
  boundRef.current = bound;
  const [failure, setFailure] = useState<SurfaceFailureReason | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [stale, setStale] = useState(false);
  const lease = useRef<SurfaceSessionLease | undefined>(undefined);

  const invalidate = useRef(() => undefined as void);
  invalidate.current = () => {
    lease.current?.close(latestBridge.current);
    lease.current = undefined;
    setSession(null);
    setBound(undefined);
    if (visibleNow.current) {
      setAttempt((previous) => previous + 1);
    } else {
      setStale(true);
    }
  };

  // 一代会话：换代（重试、作废后重开）、换界面、停用即吊销上一代。
  useEffect(() => {
    setSession(null);
    setBound(undefined);
    setFailure(null);
    reset.current();
    return () => {
      lease.current?.close(latestBridge.current);
      lease.current = undefined;
    };
  }, [attempt, active, surface.id, surface.pluginId]);

  useStaleReopen(stale, visible, setStale, setAttempt);
  useFailureRelease(failure, visible, lease, latestBridge, setStale);

  const wanted = active && bridge !== undefined && session === null && failure === null && !stale;
  useEffect(() => {
    if (!wanted || bridge === undefined) {
      return;
    }
    let disposed = false;
    const target = { pluginId: surface.pluginId, id: surface.id };
    void openSession(bridge, target).then((opened) => {
      if (disposed) {
        if (typeof opened !== 'string') {
          closeSurfaceSession(bridge, opened.sessionToken);
        }
        return;
      }
      if (typeof opened === 'string') {
        setFailure(opened);
        return;
      }
      lease.current = leaseOf(opened, latestBridge, boundRef, invalidate, setBound);
      setBound(bridge);
      setSession(opened);
    });
    return () => {
      disposed = true;
    };
  }, [wanted, bridge, attempt, surface.id, surface.pluginId]);

  useReconnect({ bridge, bound, session, lease, invalidate });
  useRegistration(useSurfaceRetentionRegistry(), session, lease, latestBridge);

  const forward = useForwardingBridge(boundRef);
  const sessionToken = useMemo(
    () =>
      session === null
        ? undefined
        : () => lease.current?.token() ?? Promise.reject(new Error(DISCONNECTED)),
    [session],
  );

  return {
    session,
    sessionToken,
    failure,
    setFailure,
    attempt,
    /** 会话已确认在当前这条桥上；断连或重连待确认时为假，承载器据此冻结。 */
    connected: session !== null && bridge !== undefined && bridge === bound,
    /** 已确认的那条桥的端点（iframe 地址按它拼）；断连期间保持不变，iframe 不换地址。 */
    previewOrigin: bound?.previewOrigin,
    bridge: bound === undefined ? undefined : forward,
    retry: () => setAttempt((previous) => previous + 1),
  };
}

/**
 * 会话的租约。续期一律经此刻最新的桥：重连后那一次没送达时，重试同样落在新桥上；
 * 续期成功且确认它的正是最新的桥，即换绑过去。
 */
function leaseOf(
  session: SurfaceSession,
  latestBridge: Ref<PluginSurfaceBridge | undefined>,
  boundRef: Ref<PluginSurfaceBridge | undefined>,
  invalidate: Ref<() => void>,
  setBound: (bridge: PluginSurfaceBridge) => void,
): SurfaceSessionLease {
  return createSurfaceSessionLease({
    session,
    bridge: () => latestBridge.current,
    onRejected: () => invalidate.current(),
    onRenewed: (renewedBy) => {
      const latest = latestBridge.current;
      if (latest !== undefined && renewedBy === latest && latest !== boundRef.current) {
        setBound(latest);
      }
    },
  });
}

async function openSession(
  bridge: PluginSurfaceBridge,
  surface: { readonly pluginId: string; readonly id: string },
): Promise<SurfaceSession | SurfaceFailureReason> {
  try {
    const parsed = surfaceSessionOf(
      await bridge.call('plugin.surface.open', {
        pluginId: surface.pluginId,
        surfaceId: surface.id,
      }),
    );
    if (parsed === null) {
      return 'open';
    }
    if (pluginSurfaceUrl(bridge.previewOrigin, parsed.path, parsed.execution) === null) {
      closeSurfaceSession(bridge, parsed.sessionToken);
      return 'address';
    }
    return parsed;
  } catch {
    return 'open';
  }
}

/** 隐藏期间作废的，再次显示时才重开（不为看不见的界面签发）。 */
function useStaleReopen(
  stale: boolean,
  visible: boolean,
  setStale: (value: boolean) => void,
  setAttempt: (update: (previous: number) => number) => void,
) {
  useEffect(() => {
    if (stale && visible) {
      setStale(false);
      setAttempt((previous) => previous + 1);
    }
  }, [stale, visible, setStale, setAttempt]);
}

/** 失败态不保留：吊销会话；隐藏之后再显示即重新打开。 */
function useFailureRelease(
  failure: SurfaceFailureReason | null,
  visible: boolean,
  lease: Ref<SurfaceSessionLease | undefined>,
  bridge: Ref<PluginSurfaceBridge | undefined>,
  setStale: (value: boolean) => void,
) {
  useEffect(() => {
    if (failure === null) {
      return;
    }
    lease.current?.close(bridge.current);
    lease.current = undefined;
    if (!visible) {
      setStale(true);
    }
  }, [failure, visible, lease, bridge, setStale]);
}

/**
 * 重连：同一端点先续期确认（成功由租约的 `onRenewed` 换绑；没送达由租约按重试间隔经最新的桥继续，
 * 直到到期作废）；端点变了（宿主换了进程）直接作废。
 */
function useReconnect(input: {
  readonly bridge: PluginSurfaceBridge | undefined;
  readonly bound: PluginSurfaceBridge | undefined;
  readonly session: SurfaceSession | null;
  readonly lease: Ref<SurfaceSessionLease | undefined>;
  readonly invalidate: Ref<() => void>;
}) {
  const { bridge, bound, session, lease, invalidate } = input;
  useEffect(() => {
    if (bridge === undefined || bound === undefined || session === null || bridge === bound) {
      return;
    }
    if (bridge.previewOrigin !== bound.previewOrigin) {
      invalidate.current();
      return;
    }
    void lease.current?.renew(bridge);
  }, [bridge, bound, session, lease, invalidate]);
}

function useRegistration(
  registry: SurfaceRetentionRegistry | null,
  session: SurfaceSession | null,
  lease: Ref<SurfaceSessionLease | undefined>,
  bridge: Ref<PluginSurfaceBridge | undefined>,
) {
  useEffect(() => {
    if (registry === null || session === null) {
      return;
    }
    return registry.register({
      close: () => lease.current?.close(bridge.current),
    });
  }, [registry, session, lease, bridge]);
}

/** 端口与平台请求用的桥：身份稳定，调用时转给当前已确认的桥。 */
function useForwardingBridge(bound: Ref<PluginSurfaceBridge | undefined>): PluginSurfaceBridge {
  return useMemo<PluginSurfaceBridge>(
    () => ({
      get previewOrigin() {
        return bound.current?.previewOrigin;
      },
      call: (method, params) =>
        bound.current === undefined
          ? Promise.reject(new Error(DISCONNECTED))
          : bound.current.call(method, params),
      openPluginTopic: (request) => {
        const target = bound.current;
        return target?.openPluginTopic === undefined
          ? Promise.reject(new Error(DISCONNECTED))
          : target.openPluginTopic(request);
      },
    }),
    [bound],
  );
}

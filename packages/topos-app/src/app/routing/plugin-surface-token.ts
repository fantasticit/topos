import type { PluginSurfaceBridge } from './plugin-surface-host-types.js';
import type { SurfaceSession } from './plugin-surface-session.js';

/** 到期前这么久续期：给一次失败后的重试留出余量。 */
export const SURFACE_RENEW_LEAD_MS = 60_000;
/** 续期没能送达（通道抖动、宿主忙）时，隔这么久再试，直到真正到期。 */
const RENEW_RETRY_MS = 10_000;
/** control 调用前的余量：剩不到这么久就先续一次再发。 */
const CALL_MARGIN_MS = 5_000;

type CallBridge = Pick<PluginSurfaceBridge, 'call'>;

/** `renewed`：宿主延长了同一枚凭证；`rejected`：宿主拒绝并已吊销；`unreachable`：没送达。 */
export type SurfaceRenewal = 'renewed' | 'rejected' | 'unreachable';

export interface SurfaceSessionLease {
  /** control 调用前取凭证：临近到期先续期；续不上就拒绝执行，不交出将失效的凭证。 */
  token(): Promise<string>;
  /** 经给定的桥续一次（重连后用新桥确认旧会话是否仍被宿主承认）。 */
  renew(bridge: CallBridge): Promise<SurfaceRenewal>;
  /** 吊销这枚凭证并停止续期；幂等，失败不报。没有桥时只停续期。 */
  close(bridge: CallBridge | undefined): void;
}

/**
 * 界面会话的租约：**同一枚凭证滑动续期**，不再换签。iframe 文档、嵌入模块与它们的子资源都按
 * 这枚凭证寻址，换一张新的就等于重新加载；所以只在宿主拒绝（任一原因）时作废，交给承载器重开。
 *
 * 定时器在到期前 `SURFACE_RENEW_LEAD_MS` 触发，隐藏的界面同样续；当时没有桥（断连）就不排下一次，
 * 由重连那一刻的 `renew(newBridge)` 接上。没送达（宿主忙、超时）每 `RENEW_RETRY_MS` 经**此刻最新的桥**
 * 重试，直到真正到期才作废——重连后那一次没送达也照此重试，不会停在冻结态。窗口挂起导致定时器迟到
 * 时，control 调用前的检查兜底。续期成功时经 `onRenewed` 告诉调用方是哪条桥确认的（据此换绑）。
 */
export function createSurfaceSessionLease(input: {
  readonly session: SurfaceSession;
  readonly bridge: () => CallBridge | undefined;
  readonly onRejected: () => void;
  readonly onRenewed?: ((bridge: CallBridge) => void) | undefined;
}): SurfaceSessionLease {
  const { session } = input;
  const state: LeaseState = { expiresAt: session.expiresAt, finished: false };
  let pending: Promise<RenewOutcome> | undefined;

  const reject = () => {
    finish(state);
    input.onRejected();
  };
  const schedule = (delay: number) => {
    clearTimer(state);
    if (!state.finished && state.expiresAt !== undefined) {
      state.timer = setTimeout(onTimer, Math.max(0, delay));
    }
  };
  const settle = (bridge: CallBridge, { result, expiresAt }: RenewOutcome): SurfaceRenewal => {
    if (state.finished) {
      return result;
    }
    if (result === 'renewed' && expiresAt !== undefined) {
      state.expiresAt = expiresAt;
      schedule(expiresAt - Date.now() - SURFACE_RENEW_LEAD_MS);
      input.onRenewed?.(bridge);
    } else if (result === 'rejected') {
      reject();
    } else if (state.expiresAt !== undefined && Date.now() >= state.expiresAt) {
      reject();
    } else {
      schedule(RENEW_RETRY_MS);
    }
    return result;
  };
  const renew = (bridge: CallBridge): Promise<SurfaceRenewal> => {
    pending ??= renewOnce(bridge, session.sessionToken).finally(() => {
      pending = undefined;
    });
    return pending.then((outcome) => settle(bridge, outcome));
  };
  function onTimer() {
    state.timer = undefined;
    const bridge = input.bridge();
    if (bridge !== undefined) {
      void renew(bridge);
    }
  }
  schedule((state.expiresAt ?? 0) - Date.now() - SURFACE_RENEW_LEAD_MS);

  return {
    async token() {
      if (state.finished) {
        throw new Error('插件界面连接已失效，请重新打开该界面。');
      }
      if (state.expiresAt === undefined || Date.now() + CALL_MARGIN_MS < state.expiresAt) {
        return session.sessionToken;
      }
      const bridge = input.bridge();
      if (bridge === undefined || (await renew(bridge)) !== 'renewed') {
        throw new Error('插件界面连接未能更新，请重试。');
      }
      return session.sessionToken;
    },
    renew,
    close(bridge) {
      finish(state);
      if (bridge !== undefined) {
        closeSurfaceSession(bridge, session.sessionToken);
      }
    },
  };
}

interface LeaseState {
  expiresAt: number | undefined;
  finished: boolean;
  timer?: ReturnType<typeof setTimeout> | undefined;
}

interface RenewOutcome {
  readonly result: SurfaceRenewal;
  readonly expiresAt?: number | undefined;
}

function clearTimer(state: LeaseState): void {
  if (state.timer !== undefined) {
    clearTimeout(state.timer);
    state.timer = undefined;
  }
}

function finish(state: LeaseState): void {
  state.finished = true;
  clearTimer(state);
}

async function renewOnce(bridge: CallBridge, sessionToken: string): Promise<RenewOutcome> {
  try {
    const value = await bridge.call('plugin.surface.renew', { sessionToken });
    const next = (value as { expiresAt?: unknown } | null)?.expiresAt;
    return typeof next === 'number' && Number.isFinite(next)
      ? { result: 'renewed', expiresAt: next }
      : { result: 'unreachable' };
  } catch (error) {
    return { result: isRenewalRejection(error) ? 'rejected' : 'unreachable' };
  }
}

/** 吊销一枚凭证：通知宿主，失败不报（宿主那边幂等，凭证也会自然到期）。 */
export function closeSurfaceSession(bridge: CallBridge, sessionToken: string): void {
  void bridge.call('plugin.surface.close', { sessionToken }).catch(() => undefined);
}

/** 宿主明确拒绝（任一原因）。原因只供诊断，App 不按原因分支（design「续期」）。 */
function isRenewalRejection(error: unknown): boolean {
  const data = (error as { data?: unknown } | null)?.data;
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as { code?: unknown }).code === 'PLUGIN_SURFACE_RENEWAL_REJECTED'
  );
}

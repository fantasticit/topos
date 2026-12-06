/**
 * 与后台服务的连接处境（U21）：横幅据它说「正在连接 / 正在重新连接（第 n 次）/ 无法连接 /
 * 已重新连接」。
 *
 * ## 事实从哪来
 *
 * 壳已经不守着后台服务进程了（`sidecar-notice.ts` 文件头），所以两样计数分开取：
 *
 * - **第几次重连**：页面自己那条重连循环（`watchHostBridge`）每没连上一轮记一次。
 *   后台服务起得慢时这一轮也会落空（壳还没拿到端口），所以它只用来报「第 n 次」，不用来判失败。
 * - **启动失败**：壳每次真的连不上后台服务都会派一条 `failed` 通报（`connect_and_report`）。
 *   连续 {@link FAILED_AFTER} 次改报「无法连接」并给「重试」。
 *
 * 判失败后重连循环并不停，后台服务自己恢复了照样接上。「重试」清零计数并让循环立刻再试一轮。
 */
export const FAILED_AFTER = 3;

export type HostConnectionPhase = 'connecting' | 'connected' | 'reconnecting' | 'failed';

export interface HostConnectionState {
  readonly phase: HostConnectionPhase;
  /** 自上次连上（或上次重试）以来，重连循环落空的轮数。 */
  readonly attempts: number;
  /** 自上次连上（或上次重试）以来，壳报来的连续启动失败次数。 */
  readonly startFailures: number;
  /** 连上过至少一次。区分「启动时首连」与「断了再连」。 */
  readonly everConnected: boolean;
  /** 刚从断连中恢复：横幅说一声「已重新连接」，随后由界面撤掉。 */
  readonly recovered: boolean;
}

export type HostConnectionEvent =
  | { readonly type: 'up' }
  | { readonly type: 'down' }
  | { readonly type: 'attempt-failed' }
  | { readonly type: 'start-failed' }
  | { readonly type: 'retry' }
  | { readonly type: 'recovered-shown' };

export const INITIAL_CONNECTION: HostConnectionState = {
  phase: 'connecting',
  attempts: 0,
  startFailures: 0,
  everConnected: false,
  recovered: false,
};

function waitingPhase(state: HostConnectionState): HostConnectionPhase {
  return state.everConnected ? 'reconnecting' : 'connecting';
}

export function reduceHostConnection(
  state: HostConnectionState,
  event: HostConnectionEvent,
): HostConnectionState {
  switch (event.type) {
    case 'up':
      return {
        phase: 'connected',
        attempts: 0,
        startFailures: 0,
        everConnected: true,
        recovered: state.everConnected && state.phase !== 'connected',
      };
    case 'down':
      return state.phase === 'connected'
        ? { ...state, phase: 'reconnecting', attempts: 0, startFailures: 0, recovered: false }
        : state;
    case 'attempt-failed':
      return state.phase === 'connected' ? state : { ...state, attempts: state.attempts + 1 };
    case 'start-failed': {
      if (state.phase === 'connected') {
        return state;
      }
      const startFailures = state.startFailures + 1;
      return {
        ...state,
        startFailures,
        phase: startFailures >= FAILED_AFTER ? 'failed' : state.phase,
      };
    }
    case 'retry':
      return state.phase === 'failed'
        ? { ...state, attempts: 0, startFailures: 0, phase: waitingPhase(state) }
        : state;
    case 'recovered-shown':
      return state.recovered ? { ...state, recovered: false } : state;
  }
}

type Listener = () => void;

/**
 * 每个窗口一份（每个 webview 是自己的 JS 上下文，各连各的）。`use-host.ts` 往里报事实，
 * 横幅经 `useSyncExternalStore` 读；「重试」经 {@link HostConnectionStore.onRetry} 叫醒重连循环。
 */
export interface HostConnectionStore {
  readonly get: () => HostConnectionState;
  readonly subscribe: (listener: Listener) => () => void;
  readonly report: (event: HostConnectionEvent) => void;
  /** 订阅「用户按了重试」。返回退订函数。 */
  readonly onRetry: (listener: Listener) => () => void;
}

export function createHostConnectionStore(): HostConnectionStore {
  let state = INITIAL_CONNECTION;
  const listeners = new Set<Listener>();
  const retryListeners = new Set<Listener>();
  return {
    get: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    report: (event) => {
      const next = reduceHostConnection(state, event);
      if (next === state) {
        return;
      }
      state = next;
      listeners.forEach((listener) => listener());
      if (event.type === 'retry') {
        retryListeners.forEach((listener) => listener());
      }
    },
    onRetry: (listener) => {
      retryListeners.add(listener);
      return () => retryListeners.delete(listener);
    },
  };
}

/** 本窗口那一份。 */
export const hostConnection = createHostConnectionStore();

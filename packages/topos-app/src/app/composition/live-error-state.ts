import type { LiveState } from './live-state-types.js';

export type LiveErrorAction = {
  readonly type: 'error';
  readonly message: string;
  readonly source?: 'connection' | undefined;
  readonly code?: string | undefined;
  readonly clearCode?: string | undefined;
  readonly pluginIds?: readonly string[] | undefined;
  /**
   * 这次失败**属于哪条会话**。不给即与会话无关（连不上宿主之类）。
   *
   * 少了它，一条会话的失败会跟着用户走到下一条会话上：那条占用提示仍挂着，
   * 而「强制接管」按钮绑的是**当前**会话——点下去会对一条从没被锁过的会话
   * 强抢锁，还把上一条会话的话灌进去。
   */
  readonly sessionId?: string | undefined;
};

/** 异步恢复只能清理自身留下的错误，不能抹掉后来发生的保存或会话失败。 */
export function applyLiveError(state: LiveState, action: LiveErrorAction): LiveState {
  if (action.clearCode !== undefined && action.clearCode !== state.lastErrorCode) {
    return state;
  }
  return {
    ...state,
    lastError: action.message,
    lastErrorCode: action.code ?? '',
    lastErrorPluginIds: action.pluginIds ?? [],
    lastErrorSource: action.source ?? 'action',
    lastErrorSessionId: action.sessionId ?? '',
  };
}

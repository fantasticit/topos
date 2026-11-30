import type { LiveAction, LiveState } from './live-state.js';

/** 异步恢复只能清理自身留下的错误，不能抹掉后来发生的保存或会话失败。 */
export function applyLiveError(
  state: LiveState,
  action: Extract<LiveAction, { type: 'error' }>,
): LiveState {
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

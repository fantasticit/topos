import { useCallback, type Dispatch } from 'react';
import { shouldFollowSession } from '@/app/composition/app-flows.js';
import type { AppAction, AppState } from '@/app/composition/app-state.js';
import type { LiveAction } from '@/app/composition/live-state.js';
import { useWorkspaceRefs } from '@/app/composition/use-root-derivations.js';

/**
 * 实时派发：先交给实时状态，再按需把画面跟到正在出帧的会话。
 *
 * 从 `AppWorkspace` 原样搬出，判据与注释不变。
 */
export function useFollowingLiveDispatch(
  state: AppState,
  dispatchLive: Dispatch<LiveAction>,
  dispatch: Dispatch<AppAction>,
): (action: LiveAction) => void {
  const { currentRef, routeRef } = useWorkspaceRefs(state);
  return useCallback(
    (action: LiveAction) => {
      dispatchLive(action);
      /*
       * **这里只认 `frame`，不认 `frames`，而那是对的。**
       *
       * 批量那一档只在 `attach` 之后产生，而 `attach` 只对**已经是当前**的那条会话发生
       * （`use-session-attach.ts`）——它要跟的那个"跟过去"因此早就发生过了。写成第三处
       * 按类型分流的地方却不同步，是 `envelope.ts` 的 `wireEnvelope` 点名要防的坑，
       * 所以这条不同步是**记下来的**，不是漏掉的。
       */
      if (action.type === 'envelope' && action.envelope.type === 'frame') {
        /*
         * **只在"用户没在看别的东西"时才跟过去。**
         *
         * `select-session` 会强制 `route: 'transcript'`（`app-state.ts`），而流式
         * 输出期间 delta 每秒几十条。原来的条件是"当前会话的帧就跟"，于是用户点进
         * 资料库 / 连接 / 流程，下一帧就把他弹回对话页——那几个页面在模型说话
         * 期间事实上不可达。
         *
         * 从起始页跟过去仍然要保留：那正是"刚发完一句话，画面转到对话里"。
         * **但只跟当前这条**——只写"在起始页就跟"的话，用户点了新建回到起始页时，
         * 上一条还在流式输出的会话每来一帧都把他拽回去。那不是修好了劫持，
         * 是把它换了个方向（实测复现）。
         */
        const sessionId = action.envelope.sessionId;
        if (shouldFollowSession(routeRef.current, currentRef.current, sessionId)) {
          dispatch({ type: 'select-session', sessionId });
        }
      }
    },
    [currentRef, routeRef, dispatch, dispatchLive],
  );
}

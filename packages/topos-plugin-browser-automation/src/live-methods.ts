/**
 * 实时画面页签（U30）的约定：control 方法名与答复。只有常量与类型，界面打包时可以放心引用。
 */

/** 对话右侧页签界面的标识。 */
export const LIVE_SURFACE_ID = 'browser-automation-live';

/** 取一帧：参数 `{ sessionId }`。 */
export const LIVE_FRAME = 'browser-automation.live.frame';
/** 暂停并接管：参数 `{ sessionId }`。暂停该会话的浏览器调用，把它最近在用的标签页带到前台。 */
export const LIVE_PAUSE = 'browser-automation.live.pause';
/** 交还给智能体：参数 `{ sessionId }`。 */
export const LIVE_RESUME = 'browser-automation.live.resume';

export const LIVE_METHODS = [LIVE_FRAME, LIVE_PAUSE, LIVE_RESUME] as const;

/**
 * 一帧的答复。`idle`：该会话此刻没有在用的标签页（或浏览器没在运行）。`paused` 时仍带画面（取得到
 * 的话）。`image` 是 JPEG 的 base64。
 */
export type LiveFrame =
  | { readonly state: 'idle' }
  | {
      readonly state: 'operating' | 'paused';
      readonly url?: string;
      readonly image?: string;
    };

/** 暂停的答复：带不到前台（标签页已不在）时不暂停。 */
export interface LivePauseResult {
  readonly paused: boolean;
}

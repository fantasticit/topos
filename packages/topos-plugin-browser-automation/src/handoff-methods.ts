/**
 * 接管卡的约定：工具发出的输入请求、卡上的作答值、「打开浏览器」那个 control 的方法名与答复。
 * 后端（`tool/handoff.ts`、`handoff-control.ts`）与接管卡界面共用这一份；这里只有常量与类型，
 * 不引入任何只能在宿主进程里跑的模块，界面打包时可以放心引用。
 */

/** 本插件的标识（清单 `name`）：输入请求按它与界面标识找到接管卡。 */
export const PLUGIN_ID = '@topos/plugin-browser-automation';

/** 接管卡界面的标识：声明在输入请求槽里的那个界面。 */
export const HANDOFF_SURFACE_ID = 'browser-automation-handoff';

/** 把接管的那个标签页带到前台。参数 `{ sessionId, tabId }` 原样取自请求的 `payload`。 */
export const HANDOFF_REVEAL = 'browser-automation.handoff.reveal';

export const HANDOFF_METHODS = [HANDOFF_REVEAL] as const;

/** 卡上的两个作答选项：用户说做完了、用户取消。 */
export const HANDOFF_DONE_CHOICE = 'done';
export const HANDOFF_CANCEL_CHOICE = 'cancel';

/** 输入请求 `configuration.payload` 的形状。 */
export interface HandoffPayload {
  readonly sessionId: string;
  readonly tabId: string;
  /** `协议://主机[:端口]`。 */
  readonly site: string;
  /** 模型给出的原因，原文。 */
  readonly reason: string;
}

/** 「打开浏览器」的答复：只有成与不成，不带原因（原因不是给用户看的）。 */
export interface HandoffRevealResult {
  readonly revealed: boolean;
}

/** 本插件在清单里声明的各块界面（`declares.surfaces[].id`）；入口与运行时共用这一份。 */
export const SURFACE_IDS = Object.freeze({
  /** 「Agent 运行时」页面（route）。 */
  runtimes: 'agent-runtimes',
  /** 设置弹窗里的「Agent 对话」一格（settings / pane）。 */
  conversationSettings: 'agent-conversation',
  /** 「任务监控」页签里的「Agent 运行」分区（conversation-inspector）。 */
  runs: 'agent-runs',
  /** 一项外部任务的详情面板（conversation-overlay，只由本插件界面打开）。 */
  taskDetails: 'task-details',
  /** 外部轮次的脚注卡（transcript-card，实时卡实例）。 */
  turnFooter: 'turn-footer',
  /** 这一句交给本机运行时时，输入框底部的授权行（composer-addon，bottom）。 */
  grantRow: 'grant-row',
  /** 固定执行的会话里，输入框顶部的身份行（composer-addon，top）。 */
  sessionIdentity: 'session-identity',
  /** 固定执行的会话里，工具条上的执行目录（composer-addon，popover）。 */
  sessionDirectory: 'session-directory',
});

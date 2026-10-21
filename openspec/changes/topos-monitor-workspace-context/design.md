# 任务监控分区恢复工作区上下文

## 根因与范围

`ConversationWorkspace` 给检视分区传了当前会话，未传当前工作区。插件界面的 `workspace.current` 因此被平台拒绝；需要工作区才能取数的分区收不到首份结果，最终显示加载超时。本次只补齐现有 `PluginSurfaceHost` 的通用 `workspace` 端口，不调整分区视觉或状态定义。

## UX 初稿

![屏幕 M1：任务监控分区修复前后的局部界面，亮色，v2，2026-10-21，初稿](assets/monitor-context-v2-light.png)

![屏幕 M1：任务监控分区修复前后的局部界面，暗色，v2，2026-10-21，初稿](assets/monitor-context-v2-dark.png)

设计源：`assets/monitor-context-v2.html`，引入 App 实际 `tokens.css`，由无头 Chrome 分别截图亮暗两档。v2 替代 v1 的数据流程图，因为 v1 没有展示用户可见界面。沿用 `topos-unified-plugin-boundary` 的 S-APP-06 分区槽与 S-APP-11b 运行记录设计；图中左右分别是原先持续骨架与恢复后的首份答复。工作区和会话都可用时，分区按原设计显示记录或空态。任一端口真实不可用时，原有超时与失败状态仍生效；失败、停用与 390px 窄窗画法继续参照 S-APP-06 的对应初稿。

入口为当前会话的「任务监控」页签。用户打开后直接看到加载结果；失败时仍可重新加载或前往插件页。关闭侧栏、切换页签、键盘焦点、亮暗主题、窄窗口与减少动态效果均沿用 S-APP-06，不新增交互与动画。

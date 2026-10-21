# 任务监控工作区上下文

![屏幕 M1：任务监控修复前后的局部界面，亮色，v2，2026-10-21，初稿](../../assets/monitor-context-v2-light.png)

![屏幕 M1：任务监控修复前后的局部界面，暗色，v2，2026-10-21，初稿](../../assets/monitor-context-v2-dark.png)

设计源：`../../assets/monitor-context-v2.html`。v2 替代不含界面的 v1 流程图。沿用 S-APP-06 的失败卡、亮暗、窄窗口、长文本、键盘焦点与减少动态效果要求。

## Scenario: 分区读取当前工作区

- **GIVEN** 当前会话属于已打开的工作区，插件声明会话检视分区
- **WHEN** 分区经平台请求 `workspace.current`
- **THEN** 平台返回当前工作区的标识与名称，分区可继续读取并上报首份状态
- **AND** 加载骨架 SHALL 随首次上报结束，运行记录或空态按原设计出现
- **AND** 切换工作区后 SHALL 使用新工作区上下文，不沿用旧值

## Scenario: 工作区不可用

- **GIVEN** 当前没有可用工作区
- **WHEN** 分区请求 `workspace.current`
- **THEN** 平台沿用现有拒绝结果，不伪造工作区
- **AND** 原有失败与重试路径保持可操作

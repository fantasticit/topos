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

## M2：内嵌内容高度（UX 初稿 v3，2026-10-21）

![屏幕 M2：成员卡与团队活动截断前后对照，亮色，v3，2026-10-21，初稿](../../assets/monitor-content-v3-light.png)

![屏幕 M2：成员卡与团队活动截断前后对照，暗色，v3，2026-10-21，初稿](../../assets/monitor-content-v3-dark.png)

设计源：`../../assets/monitor-content-v3.html`。延续 M1 的任务监控入口与现有成员卡；内容增长不改变页面导航、状态文案和卡内长文本滚动。

## Scenario: 成员卡与团队活动显示全部内容

- **GIVEN** 成员卡或团队活动通过隔离 iframe 呈现，插件内容高于首次占位高度
- **WHEN** 插件界面完成渲染或内容随会话推进而增长
- **THEN** 插件 SHALL 上报内容高度，宿主 SHALL 把 iframe 扩至该高度
- **AND** 成员卡 SHALL 不在卡片中途被裁断，团队活动 SHALL 显示标题后的内容
- **AND** 长文本 SHALL 继续在现有卡片内部滚动，亮暗、窄窗口、键盘焦点与减少动态效果遵循既有设计

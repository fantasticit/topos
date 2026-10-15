# 插件页列表规范增量

## Requirement: 插件页直接呈现插件组

### Scenario: 单一内容页不重复显示页签

- **GIVEN** 用户从侧边栏进入「插件」页面
- **WHEN** App 渲染插件管理内容
- **THEN** 页面 SHALL 在标题后直接呈现插件内容组，不得再显示只有「插件」一项的 tablist
- **AND** 命令读取错误、可配置插件与内置插件 SHALL 保持现有 DOM 阅读顺序

### Scenario: 固定启用项在自己的区段内优先暴露配置缺口

- **GIVEN** `plugin.list` 同时返回可开关待配置、可开关普通、固定启用待配置和固定启用普通条目
- **WHEN** App 渲染内置插件列表
- **THEN** 条目 SHALL 按上述四档顺序排列
- **AND** 每档内部 SHALL 保留宿主清单顺序
- **AND** 固定启用且待配置的条目 SHALL 位于所有可开关项之后、其他固定启用项之前
- **AND** 排序 SHALL 只使用 `needsConfig`、`pinned`、`requiredBy` 与 `lockedBy` 等通用协议字段，
  不得识别插件 ID、包名或静态导入 owner 实现
- **AND** 配置入口、开关和固定状态 SHALL 共用行末动作区

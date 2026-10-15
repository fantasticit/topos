# 任务：插件配置二级页

> 状态按 2026-10-15 的实现进度记录。S4 由另一条工作线承担（与卡片按钮修复同文件，避免冲突）。

- [x] S1 契约：同一插件至多一个插件页配置界面（`settingsPlacement` 缺省等同 `plugin`），整份清单拒收；随仓清单全量通过校验。
- [x] S2 四个 owner（消息助理、MCP 服务、知识库、Agent 运行时）迁入 settings 槽 `plugin` 放置；智能体 order 200、定时任务 order 300 声明 primary；`*_ROUTE_SURFACE` 改名。
- [x] S3 App：`AppState.pluginConfig` 与 `open/close-plugin-config`；二级页（模型一节 + 插件界面，embedded/isolated 同路径）；工作栏返回与面包屑；`navigation.targets` 生成配置句柄；旧 route 回落起始页；返回后焦点恢复钩子；侧栏与命令面板按同一 order 数轴排序（裁决 8）。
- [ ] S4 卡片「配置」按钮合并：卡片上的「配置模型」「查看模型配置」「打开设置」三个入口收成唯一的「配置」（`data-plugin-config-open="<插件 id>"`，点击派发 `open-plugin-config`；未启用时禁用并说明原因）；删除 `CapabilityModelDialog` 弹窗外壳（`ModelSlot` 迁入 `PluginModelSection`）；「可配置的插件」一组只收能力表不认识的插件，不再为同一插件重复出卡。
- [ ] S5 验收补齐：窄窗口 390px 与长标题的浏览器用例；暗色。
- [ ] S6 清理：删除 `PluginCatalogPane` 的「打开设置」弹窗路径（随 S4）。

## 已知口子

- `PluginsPane` 已接 `restoreFocusTo`，但在 S4 之前页面上没有 `data-plugin-config-open` 按钮，返回后的焦点恢复只有钩子级用例覆盖，没有端到端用例。
- 二级页目前由程序入口（`navigation.open`、`open-plugin-config`）到达，卡片入口等 S4。

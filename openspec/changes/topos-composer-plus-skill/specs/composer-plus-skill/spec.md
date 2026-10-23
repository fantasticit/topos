# 输入框添加菜单的插件候选

## S1，2026-10-22，v1，实现前初稿

设计源：[亮色 HTML](../../assets/composer-plus-skill.html)、[暗色 HTML](../../assets/composer-plus-skill-dark.html)。

![S1 亮色初稿](../../assets/composer-plus-skill-light.png)

![S1 暗色初稿](../../assets/composer-plus-skill-dark.png)

### 场景：从添加菜单插入插件候选

- **WHEN** 已启用插件提供带引用类型的斜杠候选，用户打开输入框「＋」菜单
- **THEN** 菜单 MUST 按来源标题显示有候选的入口；展开后 MUST 列出来源候选，选中后 MUST 在编辑器光标处插入其结构化引用并关闭菜单，不自动发送。
- **AND** 候选来源必须与 `/` 清单一致；重新打开菜单会刷新名单；来源为空、停用或失败时不显示空入口，其余菜单项继续可用。
- **AND** Escape 或点击外部 MUST 关闭菜单且保留草稿；亮暗主题、窄窗口、长名称和键盘焦点 MUST 沿用现有浮层体系。

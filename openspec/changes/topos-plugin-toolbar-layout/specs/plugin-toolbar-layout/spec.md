## ADDED Requirements

### Requirement: 插件与技能共用目录工具栏对齐方式

两页的工具栏、页签线和列表 SHALL 对齐宿主的页边距。主面板上沿至工具栏上沿 SHALL 留出 16 CSS px。资源切换及搜索在左，管理操作组靠右，技能范围选择置于导入前。窄正文按焦点顺序换行。插件页 SHALL 在支持工作区级插件管理后再提供安装范围选择。

设计为 PL-01 至 PL-04 v4，2026-12-03，状态为初稿，设计源为 [toolbar-v4.html](../../assets/toolbar-v4.html)。

![两页亮色初稿](../../assets/toolbar-v4-light.png)

![两页暗色初稿](../../assets/toolbar-v4-dark.png)

PL-05、PL-06 v5，2026-12-03，状态为初稿，设计源为 [toolbar-v5-narrow.html](../../assets/toolbar-v5-narrow.html)。

![两页超窄布局初稿](../../assets/toolbar-v5-narrow.png)

PL-07、PL-08 v6，2026-12-03，状态为初稿，设计源为 [toolbar-v6-scope-options.html](../../assets/toolbar-v6-scope-options.html)。

![技能范围选择初稿](../../assets/toolbar-v6-scope-options.png)

#### Scenario: 同一窗口在插件与技能间切换

- **WHEN** 保持窗口和侧栏尺寸，切换插件及技能
- **THEN** 搜索起点、工具栏垂直中心和页签线同位，添加与导入按钮的右边缘分别贴齐页签线右端

#### Scenario: 正文收窄

- **WHEN** 侧栏占宽或窗口缩放使正文收窄
- **THEN** 控件沿阅读顺序重排，操作组优先整体换行，工具栏不发生横向裁切

#### Scenario: 超窄窗口内切换目录

- **WHEN** 在超窄窗口保持同一正文宽度，从技能切换到插件或切回，技能可处于任一范围
- **THEN** 两页的次要操作与主操作分别占一行并靠右，页签线保持同高，长范围选项可展开查看

#### Scenario: 窄窗口内选择长名称工作区

- **WHEN** 在技能目录中展开范围或工作区选择，通过键盘移动到较长选项
- **THEN** 列表浮层保持在窗口内，空间不足时选项换行并显示全名，可用回车选择或 Esc 返回

#### Scenario: 键盘继续操作

- **WHEN** 从搜索按 Tab 进入后续控件
- **THEN** 插件页依次可达发布和添加，技能页可达范围、出现时的工作区选择与导入，菜单和弹窗可关闭返回

# 应用主题设置面板注册规范

初稿状态：**S-THEME-01 · v1 · 2026-10-12 · 用户已确认**
设计源：[draft.html](../../assets/draft.html)

![S-THEME-01 应用主题设置入口归位](../../assets/ux-theme-settings-pane-v1.png)

## ADDED Requirements

### Requirement: 应用主题通过插件设置面板协议注册入口

应用主题插件的设置 surface MUST 声明 `settingsPlacement: 'pane'`、`settingsGroup: 'preferences'` 与非空说明。平台 MUST 仅通过通用插件目录把它呈现在全局「设置」弹窗中，不得在 App 主包 import 主题插件实现或按主题插件标识分支。

#### Scenario: 用户打开全局设置

- **WHEN** 应用主题插件处于活动状态且 surface 可用
- **THEN** 「偏好设置」分组显示「外观」
- **AND** 右侧通过通用插件 surface host 渲染主题设置内容

#### Scenario: 用户打开插件页

- **WHEN** 应用主题 surface 已注册为设置面板
- **THEN** 插件页不显示该 surface 的「打开设置」按钮
- **AND** 应用主题不会因该 surface 进入「可配置的插件」分组

### Requirement: 清单与运行时注册保持一致

发布清单与运行时 surface 定义 MUST 对标题、放置、分组及说明使用同一语义值。自动化测试 MUST 在任一侧缺失或漂移时失败。

# Cindy 页面与路由证据 v3

日期2026-11-26。安装版0.1.148；源码补充固定提交 `d0d6a9d3a31ffb16d6cf2b79c448a93a841de1fc`，本轮本地只读目录 `/tmp/topos-cindy-ux-reference`。该提交不同于v1，不混用两个提交的文件结论。

## 实机新增核对

技能阅读页实机URL为 `#/skillhub/detail?view=market&remote=web-research&catalog=market&returnTo=%2Fskillhub%2Flocal%3Ftab%3Dpublic%26q%3D%26category%3Dall`。

实际布局：整页而非弹窗；72px左右的头部含返回、标题、公开标记、作者/名称/版本、学习与克隆；其下来源切换；左约196逻辑px文件栏含SKILL.md，可调整宽度；右可滚动Markdown正文。主应用侧栏持续存在。截图像素为2倍显示，尺寸仍以源码和候选标尺区分。

本轮尝试继续导航时，AX动作未引起变化、坐标操作报noWindowsAvailable、挂载实例绑定超时，因此不把这些尝试计为新增实测；设置/供应商/插件等使用上轮实机证据与以下固定源码互证。

## 固定源码核对

以下链接均固定在同一提交，属于源码证据，不宣称与安装版完全相同。

| 主题            | 文件与结论                                                                                                                                                                                                                                                                                                                                                              |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 主路由          | [router.tsx](https://github.com/makecindy/cindy/blob/d0d6a9d3a31ffb16d6cf2b79c448a93a841de1fc/apps/desktop/src/renderer/router.tsx)：HashRouter；新建`/cc-agent/new`、会话`/cc-agent/:sessionId`、自动化`/cc-agent/scheduled`、文件`/cc-agent/files/:sessionId`；设置`/settings`；插件`/plugins`；技能`/skillhub/local`、`/skillhub/market`和统一阅读`/skillhub/detail` |
| 设置导航        | [SettingsSidebarNav.tsx](https://github.com/makecindy/cindy/blob/d0d6a9d3a31ffb16d6cf2b79c448a93a841de1fc/apps/desktop/src/renderer/components/settings/SettingsSidebarNav.tsx)：同面板tab导航，36px整行胶囊，图标15px，搜索与插件贡献分类；不是每分类一个全屏独立壳                                                                                                    |
| 设置定位        | [SettingsView.tsx](https://github.com/makecindy/cindy/blob/d0d6a9d3a31ffb16d6cf2b79c448a93a841de1fc/apps/desktop/src/renderer/components/settings/SettingsView.tsx)：`tab`和`section`参与定位；旧分类别名replace归一；插件设置由`plugin`/`pluginView`定位                                                                                                               |
| 供应商管理      | [ProvidersSection.tsx](https://github.com/makecindy/cindy/blob/d0d6a9d3a31ffb16d6cf2b79c448a93a841de1fc/apps/desktop/src/renderer/components/settings/ProvidersSection.tsx)：左224px供应商列表与右详情，两个滚动区；模型聚焦/高级参数是局部状态，不能谎称每一步都有独立URL                                                                                              |
| 添加供应商      | [AddProviderWizard.tsx](https://github.com/makecindy/cindy/blob/d0d6a9d3a31ffb16d6cf2b79c448a93a841de1fc/apps/desktop/src/renderer/components/settings/AddProviderWizard.tsx)：预设来源选择与自定义接入分开                                                                                                                                                             |
| 自定义模型来源  | [ProviderConnectionDialog.tsx](https://github.com/makecindy/cindy/blob/d0d6a9d3a31ffb16d6cf2b79c448a93a841de1fc/apps/desktop/src/renderer/components/settings/ProviderConnectionDialog.tsx)：名称、认证/协议、BaseURL、密钥、获取/选择模型、手动ID及类型、请求参数、测试与保存；获取结果是带搜索/全选/清除/确认的二级选择面                                             |
| 模型组          | [ModelGroupsSection.tsx](https://github.com/makecindy/cindy/blob/d0d6a9d3a31ffb16d6cf2b79c448a93a841de1fc/apps/desktop/src/renderer/components/settings/ModelGroupsSection.tsx)：独立设置分类，列表→模式详情、来源/选法/推理档位；当前源码view是组件内状态，不是URL子路径                                                                                               |
| 模型分类与选择  | [ModelSelector.tsx](https://github.com/makecindy/cindy/blob/d0d6a9d3a31ffb16d6cf2b79c448a93a841de1fc/apps/desktop/src/renderer/components/new-chat/ModelSelector.tsx)：搜索、侧分类、分组行、模型参数；不是下拉select                                                                                                                                                   |
| 插件/技能共用壳 | [PluginManagementLayout.tsx](https://github.com/makecindy/cindy/blob/d0d6a9d3a31ffb16d6cf2b79c448a93a841de1fc/apps/desktop/src/renderer/features/plugin/PluginManagementLayout.tsx)：共享顶部分段/搜索/动作，最大内容宽920px，卡片响应内容区宽度；已安装两列，单项不拉满                                                                                                |
| 技能阅读        | [SkillDetailLayout.tsx](https://github.com/makecindy/cindy/blob/d0d6a9d3a31ffb16d6cf2b79c448a93a841de1fc/apps/desktop/src/renderer/features/skillhub/components/SkillDetailLayout.tsx)：全页header、列布局、可调整文件侧栏与正文，支持键盘调宽                                                                                                                          |
| 技能返回        | [detailRoutes.ts](https://github.com/makecindy/cindy/blob/d0d6a9d3a31ffb16d6cf2b79c448a93a841de1fc/apps/desktop/src/renderer/features/skillhub/lib/detailRoutes.ts)：returnTo只接受技能列表地址；非法值回默认；本地与市场共用详情route                                                                                                                                  |
| 本地技能身份    | [localRoutes.ts](https://github.com/makecindy/cindy/blob/d0d6a9d3a31ffb16d6cf2b79c448a93a841de1fc/apps/desktop/src/renderer/features/skillhub/lib/localRoutes.ts)：kind/scope/name/engine/project/source共同区分本地来源，不仅一个显示名                                                                                                                                |

## 严格区分的四个模型层次

1. 供应商：连接地址、凭据与来源。
2. 模型管理：具体ID、显示名、可见性、上下文/能力等配置。
3. 分类：模型列表按用途/家族/来源筛选，改变显示集合，不改变路由或授权。
4. 模型组：引用多个已连接模型与选择规则；其产品机制不等于普通分类。Topos缺少某项机制时该图是迁移候选，不能在通用运行时中硬塞Cindy的额度/价格/远程路由。

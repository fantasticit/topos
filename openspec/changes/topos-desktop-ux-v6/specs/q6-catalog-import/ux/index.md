# Q6 真实组件 gallery 初稿索引

版本 D3，2026-11-27。16 个主要界面，待指挥逐张亮暗审阅。旧 16 份独立 HTML 已删除，不再作为设计依据。本轮不接真实能力；除设置初始焦点与侧栏身份行布局的共用修复外，不改变产品业务行为。

## 启动与状态

在仓库执行 `pnpm --filter @topos/app dev --host 127.0.0.1`，默认端口 5173，以下地址可直接打开。承载器通过静态 glob 加载本仓库 gallery 下的模块；构建检查覆盖所有 owner 的导入链，兼容上一轮 /@fs 入口；不连接宿主。若开启默认开发服务器时自动尝试启动 sidecar，这是原有开发配置的行为，gallery 自身没有宿主 bridge，也不调用 RPC。

所有入口默认 `state=main` 展示有数据的主态。追加 `&scheme=dark` 查看暗色，`&scheme=light` 查看亮色；追加 `&state=empty|loading|error|disconnected` 直达空态、加载、失败或未连接。右下角审阅工具可切换 16 个场景、状态和主题；状态切换重置局部演示草稿。工具仅在 gallery 出现。推荐窗口 1280×800，并复核 580×800。

**本轮明确授权确定性样例。** 数据为 gallery 专用夹具，不读取本机目录、不扫描历史、不存密钥、不拉取模型、不写真实存储。没有复制 Cindy 的用户、设备、金额、版本或下载量。演示按钮仅改变组件内存状态或显示“未写入真实数据”，不宣称真实操作成功。缺连接状态与样例主态可分别审阅。

## 全部入口

| 初稿                         | 功能     | gallery 地址                                                                                         | 原 v6 场景                   | Cindy 截图                                  | Cindy renderer 源码                                                          |
| ---------------------------- | -------- | ---------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------- |
| Q6-01 插件目录               | G22、G24 | [打开初稿](/gallery/q6-preview.html?view=catalog)                                                    | 31–35、113、116–118、129–133 | `plugins-dark.png`                          | `features/plugin/PluginScopePicker.tsx；PluginDevicePicker.tsx`              |
| Q6-02 本机包检查             | G23      | [打开初稿](/gallery/q6-preview.html?view=package)                                                    | 35、113                      | `plugins-dark.png`                          | `features/plugin/UpdateAllDialog.tsx`                                        |
| Q6-03 技能目录/正文/新版差异 | G25、G24 | [打开初稿](/gallery/q6-preview.html?entry=../../topos-plugin-skill/gallery/q6-preview.mjs)           | 37–47、112、121–128          | `skills-dark.png`                           | `features/skillhub/SkillhubMarketListView.tsx；SkillhubMarketDetailView.tsx` |
| Q6-04 伙伴包导入             | G17      | [打开初稿](/gallery/q6-preview.html?entry=../../topos-plugin-companions/gallery/q6-preview.mjs)      | 新增                         | `home-dark.png`                             | `无同路径实机截图；按伙伴侧栏与主对话上下文，包机制见 spec G17`              |
| Q6-05 本机来源导入           | G29      | [打开初稿](/gallery/q6-preview.html?view=model-import)                                               | 138                          | `settings-providers-dark.png`               | `components/settings/ProviderImportDialog.tsx`                               |
| Q6-06 本机模型与收藏         | G32      | [打开初稿](/gallery/q6-preview.html?entry=../../topos-plugin-local-inference/gallery/q6-preview.mjs) | 9、14–16                     | `settings-providers-dark.png`               | `components/settings/OllamaProviderDetail.tsx`                               |
| Q6-07 入口政策               | G34      | [打开初稿](/gallery/q6-preview.html?entry=../../topos-plugin-memory/gallery/q6-preview.mjs)          | 13                           | `settings-personalization-dark.png`         | `components/settings/MemorySection.tsx；CompactionSection.tsx`               |
| Q6-08 壁纸导入               | G38      | [打开初稿](/gallery/q6-preview.html?entry=../../topos-plugin-app-theme/gallery/q6-preview.mjs)       | 76、78、81、107              | `settings-appearance-dark.png`              | `components/settings/WallpaperSection.tsx；本机媒体机制见 spec G38`          |
| Q6-09 本机迁移               | G40      | [打开初稿](/gallery/q6-preview.html?view=migration)                                                  | 新增                         | `settings-general-dark.png`                 | `components/settings/SetupMigrationSection.tsx`                              |
| Q6-10 其他工具历史           | G58      | [打开初稿](/gallery/q6-preview.html?entry=../../topos-plugin-history-import/gallery/q6-preview.mjs)  | 143、169                     | `settings-providers-dark.png（仅密度参照）` | `components/settings/SessionImportSection.tsx`                               |
| Q6-11 存储与维护计划         | G61      | [打开初稿](/gallery/q6-preview.html?view=storage)                                                    | 28、147–160                  | `settings-storage-dark.png`                 | `components/settings/StorageManagementCard.tsx`                              |
| Q6-12 用量历史               | G62      | [打开初稿](/gallery/q6-preview.html?view=usage)                                                      | 139、140                     | `settings-usage-dark.png`                   | `components/settings/usage/UsageHistorySection.tsx；不迁入金额/计费`         |
| Q6-13 更新/组件/许可         | G63      | [打开初稿](/gallery/q6-preview.html?view=about)                                                      | 30、161、162、167            | `settings-about-dark.png`                   | `components/settings/AboutSection.tsx`                                       |
| Q6-14 诊断与帮助材料         | G64、G65 | [打开初稿](/gallery/q6-preview.html?view=diagnostics)                                                | 29、163–166                  | `settings-about-dark.png`                   | `components/settings/AboutSection.tsx；HelpSection.tsx`                      |
| Q6-15 退役与替代             | G69      | [打开初稿](/gallery/q6-preview.html?view=retirement)                                                 | 新增                         | `plugins-dark.png（仅壳参照）`              | `features/plugin/RetiredFeatureDetail.tsx`                                   |
| Q6-16 运行入口扩展包         | G70      | [打开初稿](/gallery/q6-preview.html?entry=../../topos-plugin-external-agent/gallery/q6-preview.mjs)  | 新增                         | `settings-providers-dark.png（仅密度参照）` | `components/settings/PiPackagesSection.tsx`                                  |

## 组件、上下文与审阅路径

- 全部使用当前真实 `AppShell`、`AppSidebar`；设置类使用 `SettingsShell`；集合使用 `CollectionShell`。设置组与行来自 `@topos/ui/v6.js`，输入、选择、开关、表格、分段、页签、模态均为真实 antd。主题直接使用现有 `antdTheme`、`applyAppearance` 与 token，不复制色板。
- 平台 9 份初稿位于 `packages/topos-app/gallery/q6-*.tsx`。插件 7 份模块分别放在其 owner 的 `gallery/q6-preview.mjs`；由预览承载器注入 React、antd 与公开 UI 控件，没有新增依赖、没有插件导入 app 内部路径、没有在平台源码硬编码插件身份。模块只用于初稿，未成为新的生产 UI 协议。
- 插件集合主态的“详情”打开资源详情；“更多”打开升级/卸载核对；退役稿默认在同一集合详情中。安装预览默认打开，关闭后回到原列表。技能“阅读”进入正文，再“查看新版差异”，保留本机/另存副本后回到原内容。
- 本机来源导入默认弹窗位于模型来源设置之上；“检查所选来源”进入脱敏确认。推理服务在模型来源的左侧来源列表/右侧详情中，拉取/取消只演示进度状态。
- 伙伴稿从侧栏伙伴分区和主对话进入包导入；不是独立管理页面。历史稿在设置的任务导入中，选记录后预览消息与目标工作区。运行包在“智能体 → Agent 运行时”的具体入口详情中。
- 存储“扫描历史”打开清理计划；安排/撤销切换本地队列状态。更新“核对安装条件”明确显示安装桥缺席。诊断预览与反馈草稿在帮助上下文中，始终不上传。热力格支持焦点、日期数值和选择，下面提供 token 明细表。
- Cindy 截图按 Retina 2× 还原逻辑尺寸；侧栏 260px、设置阅读轨道 920px、行内边距 16px，组名/行名/说明继承现有设置 token。弹窗按来源内容采用 600–760px，窄窗随 antd 回退；长表局部横向滚动。
- 减少动态关闭初稿自有动效，骨架不闪烁；减少透明为实底。Cindy 没有完整截图覆盖的新增流程，以其对应源码机制和当前产品壳推导，不能当作已完成视觉对等验收。

## 取证范围与剩余验证

已看图：Cindy 插件、技能、模型来源、存储、外观、个性化、通用、用量、关于、首页；v6 138 与 151 的亮暗帧。参考截图根目录沿用本 change 的只读 Cindy 路径；源码根为 `/tmp/topos-cindy-ux-reference/apps/desktop/src/renderer/`。

第一轮审阅的 `gal/q6-57…72-{light,dark}.png` 共 32 张已逐张查看；`report.tsv` 对应全部入口均有正文且无页面错误。重点核对并修正壳高度、侧栏身份行、导航图标、返回/关闭初始焦点、插件列表密度与蓝色普通提示。

返工后使用常规 `packages/topos-app/vite.config.ts` 对本入口执行 Vite 构建，已生成主入口与七个 owner 模块 chunk；静态导入链没有缺导出和开发态 React preamble 检查。入口继续从 app 开发服打开，不新增专用配置。当前浏览器工具启动被沙箱拒绝，未取得修后截图，不宣称亮暗视觉复审通过。

## 第一轮审阅修正

- `q6-58/59/63/65/69`：antd App 包装层设为满视口，沿用真实应用材质；身份行主按钮用剩余空间，图标按钮保持尺寸。插件集合用 8 项有语义名称的夹具、图标和启用分组，开关使用现有 antd 信息强调 token，主按钮仍为中性。
- `q6-57/60/61/62/64/66/67/68/71/72`：导航以稳定 key 和各自语义图标接线；普通说明为中性文本，不再用蓝底 info Alert。
- 共用 `SettingsShell`：初始焦点进入当前可见内容的输入/操作；只读内容聚焦容器，避开返回按钮；保留关闭后的焦点归还。画廊模态复用产品 `AppModal`，显示后聚焦内容控件，键盘导航保留 focus-visible。
- 全部界面：工作区使用“产品研发”，用户使用“林溪”，应用品牌统一“梅莉”。右下审阅工具添加场景切换，滚动内容为工具预留底部空间。

指挥需在相对路径入口重新截图，覆盖亮暗 1280×800、580px、Tab/Enter/Esc、模态焦点返回与滚动到底后的操作可达性。验证命令与实际限制见 [gallery 实施回执](../../../slices/q6-gallery.md)。

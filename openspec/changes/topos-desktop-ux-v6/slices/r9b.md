# R9b 实施回执

2026-11-27。本切片未提交、未推送、未改依赖及 lockfile。边界登记成功；事前设计与逐入口信息架构表见 [design.md 的 R9b](../design.md#r9b-设置信息架构与内容布局实施前)，亮暗结构稿在 `assets/r9b/`。图稿是实施前结构初稿，不是产品运行截图。

## 完成范围与参考

下表的参考路径均相对于只读 Cindy `apps/desktop/src/renderer/`。

| 项目／场景                      | Cindy 怎么做（源码）                                                                                                                            | 本切片改成什么                                                                                                                                                             | 删除或降级的入口                                                                                                |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 设置壳；011–030、139–146 的导航 | `components/settings/SettingsSidebarNav.tsx:81–104,173–207`：36px 紧凑导航；`pluginSettingsNavigation.ts:20–51`：由批准的声明生成设置及搜索     | 导航仅保留偏好设置／管理／支持三个可见标题，约 19 个实际顶层入口（取决于已启用核心偏好和端口）；普通设置按 group 归入插件，保留搜索和深链                                  | 不再将全部 data-security/work-mode/extensions 贡献默认铺在一级导航                                              |
| 模型；014、021、023             | `components/settings/SettingsView.tsx:653–656,709`：独立模型供应商、模型组，辅助配置作为内容组合                                                | 顶层只有模型供应商／模型组；辅助用途并入供应商下方，本机服务贡献按 model 分组在同页呈现；旧 auxiliary 目标转到小节                                                         | 辅助模型、本机服务独立一级入口；辅助页两组只读说明，无额外用途时不显示空卡                                      |
| 插件设置；036 及既有贡献设置    | `pluginSettingsNavigation.ts:20–51`：每插件可有多个公开设置，搜索覆盖全部                                                                       | 设置中的插件目录按插件列出；插件详情既有「设置」按钮复用全部非诊断贡献，而非只收第一个 plugin placement；每个公开界面保留导航句柄                                          | 开发类、记忆、自动操作能力、Agent 对话等普通贡献一级入口；没有删除功能与数据                                    |
| 任务管理；142、143、146、归档   | `components/settings/SettingsView.tsx:197–210,843–851` 将旧任务管理归入存储；截图 task-management 展示归档和数据库管理                          | Topos 保留独立存储，任务管理集合归档／导入／状态浮窗／任务整理的已有二级页，避免混入插件机制                                                                               | 四个默认一级入口；自动操作旧页更名任务整理，旧 id 与入口继续有效；与 Cindy 的组织差异源于本产品既有数据管理范围 |
| 对话设置截断；用户 44           | `SettingsView.tsx:436–454`：外层滚动、内容轨道                                                                                                  | 通用 SettingsSurface 消费已存在的 height report；iframe 得到确定高度，embedded 保持自然高度。插件设置入口启用已有 inline 文档模式，解除共享根的 100% 高度／hidden overflow | 不再依赖 iframe 默认 150px；不为具体插件设置固定内容高度                                                        |
| Token 活动；139、140，用户 45   | `components/settings/usage/UsageHistorySection.tsx:279–291` 使用 `fillWidth`；`components/new-chat/UsageHeatmap.tsx:169,188–199` 按容器宽度布局 | 移除 R8 的最多 14px 列宽覆盖，月份与日期共享 minmax(11px,1fr)，格子铺满卡片；最窄时图内横向滚动                                                                            | 固定上限导致的右侧空白；保留真实 26 周数据和原统计口径                                                          |
| 内容区宽度；用户 34 类问题      | `components/settings/SettingsView.tsx:109–110`：920px、外层 16/24 加内层 4px                                                                    | 正文和标题共用净宽 920px 的轨道，左右留白 20/24px；窄窗仍为 16px；移除保留设置页的整屏 min-height，避免多小节之间插入空屏                                                  | 旧 32/32px 留白；不改变页面数据和表单行为                                                                       |

已查看 Cindy task-management／usage 亮暗图、原型 014 亮暗图、用户 44／45 问题图。其余分页静态核对公共承载与最大宽度，未声称逐页运行通过。

## 接口与接线

- `SettingsPageRegistration.parent`、`SettingsNavItem.parent`：可选二级归属；搜索、旧深链和保留挂载仍使用原 key，默认导航仅隐藏子项。二级页头提供返回父页，已有未保存草稿保护继续生效。
- 公开 `PluginSettingsGroup` 值域不变，仅补充展示语义：preferences 为核心偏好，可进入顶层；model 并入供应商；其余进入插件。未硬编码任何插件身份、未修改 manifest 或边界守卫。
- `pluginSettingsPanesOf` 索引全部活动非诊断设置，不再只索引 pane。`PluginConfigEntry.additionalSettings` 增量保留其他公开界面；`pluginConfigTargets` 为每个界面生成同一个插件配置页句柄。
- `SettingsSurface` 同时供设置主壳与插件配置页调用；只消费现有高度回报，不新增 RPC、权限或存储。
- 辅助用途仍经既有 `auxiliary.route.*`、`model.auxiliary.*` 读取保存，不触发生成请求；本机服务页仍由其公开贡献持有。

## 验证

- `boundary confirm openspec/changes/topos-desktop-ux-v6/design.md`：成功。
- 应用定向命令：`pnpm --filter @topos/app exec vitest run test/app/composition/plugin-config-navigation.test.tsx test/app/composition/settings-registration.test.tsx test/app/composition/navigation-placement.test.tsx test/app/composition/settings-contribution-navigation.test.tsx test/app/composition/settings-about-navigation.test.ts test/features/models/ui/models-settings-page.test.tsx test/features/diagnostics/ui/usage-sections.test.tsx`：7 文件、18 用例通过。覆盖声明索引、全部配置界面、默认隐藏／搜索直达、草稿保留、停用回退、模型入口、用量分段。
- `pnpm --filter @topos/plugin-contract exec vitest run test/plugin-settings-placement.test.ts test/settings-pane-surface.test.ts`：2 文件、14 用例通过，值域／非法声明拒收仍成立。
- `pnpm --filter @topos/app typecheck`、`pnpm --filter @topos/plugin-external-agent typecheck`、`pnpm --filter @topos/plugin-contract typecheck`：通过。
- 上述三个包各自 `lint`：通过。布局修改不添加文案／颜色断言，由下节真机步骤验收。
- TDD：新增多配置界面用例在修复前因 entry 缺席而红；实现后绿。变异将 additionalSettings 的过滤改为恒 false，1 条用例失败（secondary 未挂载）；逐字节恢复后 2 条配置用例通过。
- Impeccable detect：仅 1 项 advisory，为存量热力图格子的 2px 圆角；该形状沿用参考热力图，不改设计系统。
- 开发初次误用 `pnpm ... test -- 文件`，意外启动包级测试后立即停止；期间依赖白名单用例因本轮预置 lucide 与旧白名单不同而失败，未改白名单。随后所有测试均使用 `exec vitest run` 精确选择文件，不把中止测试算通过。
- Sumi 最终检查结果见下方追加。

## 未完成、真机步骤与裁决

本切片代码范围已接线；未做原生产品运行、逐页像素或完整流程验收，按指令交指挥真机复核。不需要新增产品边界裁决。

1. 在亮／暗、常规宽／640px 以下窗口打开设置，确认默认约 19 项且仅三个组标题。搜索已移入插件的任一实际设置，进入后检查该界面和返回插件目录；停用后确认索引撤下、可用页面保留。
2. 从插件列表详情打开设置，特别检查同时提供多个设置界面的插件：每节出现一次、可保存、失败可重试。切回和关闭重开时检查草稿、焦点、滚动及工作区归属。
3. 打开原 44 的对话设置，展开自动整理和全部表单，滚至末尾确认下边框与底部留白；切换字号、窄窗、内容加载状态后仍能触达所有控件。对其他隔离设置页做同类长页检查。无高度上报的第三方 iframe 仍依赖其文档内部滚动，不能仅凭本次接线保证所有外部插件。
4. 使用情况页确认月份与格子铺满卡片，右侧末列与图例不冲突；最窄时仅热力图横向滚动，键盘焦点可见。数据保持本机真实空态／有记录状态。
5. 模型供应商检查主配置、辅助用途保存及本机服务小节，旧 auxiliary 深链定位辅助小节；确认不存在第二份顶层入口。减少动态／透明、原生主题实底由汇聚真机复验。

## 最终检查结果

- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：PASS，`check#r20261127163005930-504335`，delta 档，无待处理 next。5 项 info 是相对基线的受保护路径提示；本切片没有修改列出的 package.json 或 control 文件。
- 补充搜索直达断言后，`pnpm --filter @topos/app exec vitest run test/app/composition/plugin-config-navigation.test.tsx`：2 条通过；应用 typecheck 与相关测试／样式 ESLint 再次通过。
- `pnpm --filter @topos/plugin-acceptance exec vitest run test/package/config-surface-neutrality.test.ts test/package/platform-test-tree-isolation.test.ts`：2 文件、5 用例通过；没有放宽守卫。
- `git diff --check`：通过。保留真机待验范围，不将本回执当作视觉验收。

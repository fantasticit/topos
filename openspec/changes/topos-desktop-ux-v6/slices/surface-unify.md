# 表面统一实施回执

2026-11-28。代码与静态审计已实施；**没有完成真机验收，也没有实现任意壁纸在 100% 可见度下全像素 4.5:1 的保证**。不提交、不推送、未改依赖或 lockfile。

## 范围与事前依据

第一步已执行 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary confirm openspec/changes/topos-desktop-ux-v6/design.md`，返回「边界约定：已确认」。随后 task/context，使用 impeccable、systematic-debugging、verification-before-completion 技能。设计裁决与用户原图先写入 design.md「表面统一」，之后再改界面。

已查看用户 127/128 真机图、设计包 light-070/dark-070、routes.csv 的外观场景；参考原型只读。用户最新真机图覆盖旧 R17 高 alpha 裁决，不迁入样本数据。

表面覆盖：001/002 首页和对话、012/070–089/107/108 外观及相关浮层、041 伙伴入口，以及插件/技能/自动化/列表/设置等消费共享角色的场景。共享 CSS 影响全部 001–172 场景的相应控件，**这不是逐场景功能或截图验收记录**。

## 原卡片的实际生效链与数值

当前真实外观入口 `topos-plugin-app-theme/src/surface/standalone.tsx` 使用公开 `SettingsGroup`，卡片是 `topos-ui/src/shared/ui/v6-controls.module.css` 的 `.rows`；插件旧 `.settings-panel` 使用相同背景与边框。两者均声明 `background: var(--surface-card)`、`border: 1px solid var(--border-subtle)`，没有阴影或 backdrop-filter。

关键差异：外观 owner 的 `standalone.css` 原来在 `:root` 定义 `--surface-card: var(--card)`，在宿主 main 上定义 `--surface-card: var(--workspace-surface)`。两者都是 HSL 通道字符串，却被上述 background 当完整颜色使用，结果声明无效，回到透明。这解释了外观卡片清透、其他卡片厚重的差异。已移除这两处局部覆盖；主题预览使用自己的通道，不污染公共角色。

源码级联推导（**没有取得真浏览器 getComputedStyle，不能冒充实测**）：

| 属性            | 参考外观卡片旧值                                            | 其他壁纸卡片旧值                           | 本次统一值（暗 / 亮）                                       |
| --------------- | ----------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------- |
| 背景            | 无效声明回到 `rgba(0,0,0,0)`                                | `hsl(var(--card) / .78)`                   | `rgba(0,0,0,.04)` / `rgba(255,255,255,.04)`                 |
| 边框            | 1px solid，暗 `rgba(255,255,255,.10)`，亮 `rgba(0,0,0,.08)` | 卡片局部规则不一                           | 1px solid，暗 `rgba(255,255,255,.12)`，亮 `rgba(0,0,0,.10)` |
| 分隔线          | 同 `--border-subtle`，1px                                   | 不一                                       | 同统一边框，1px                                             |
| backdrop-filter | `none`                                                      | 输入坞/侧栏保留变量声明，变量当前为 `none` | 卡片与控件无模糊；已删除旧采样声明                          |
| box-shadow      | `none`                                                      | 局部卡片有阴影                             | 普通表面无阴影；键盘焦点轮廓保留                            |

旧输入底为亮 72% / 暗 64%，本次统一为对应白/黑 8%。行 hover 为亮黑 4% / 暗白 6%，selected 为亮黑 8% / 暗白 10%。浮层保留 96% 高不透明表面；图片缩略图、主题预览、代码内容与图表/状态标记保留内容语义。

## 实施与公共接口

- 唯一颜色入口 `topos-app/src/shared/theme/wallpaper-surfaces.css`：四类表面、边框与旧名称别名。普通主题回到 `hsl(var(--card))` / `hsl(var(--muted))`；显式减少透明及系统减少透明/增强对比/强制颜色回落实色。正文与次要角色在壁纸模式使用不透明亮 8% 灰 / 暗 96% 灰，取消文字光晕，亮暗使用相同结构；没有给文字层添加 filter 或 opacity。预览缩略图的图形透明度不是正文。
- 平台与各插件的卡片、设置组、消息气泡、建议、列表行、表格、抽屉内部卡片、次级按钮等接到共享角色。保留主操作、开关、媒体图像、代码差异和小型状态标记的语义。
- `@topos/ui` antd Provider 从已解析公共角色配置 Card/Input/Select/Button/Table/Segmented，浮层继续读 overlay；CSS 同步处理控件外层，带前后缀输入框内部不重复绘制表面。
- **新增公开接口仅为可选 CSS 角色**：`SURFACE_PROPERTIES` 增加 `--surface-control`、`--surface-row-hover`、`--surface-row-selected`、`--surface-border`。既有宿主推送、字段白名单和隔离根同步循环自动接线；保留 `--surface-input`、`--surface-card-hover` 兼容别名。没有新增 RPC、依赖或平台专有插件分支。
- R17 检查扩展到全部插件 src（包括 surface-activity/surface-cards），从仅拒绝实底扩展为卡片/控件背景只消费角色、禁止自建 tint、禁止 backdrop-filter、禁止组件重定义公共表面。浮层、媒体、主题预览与图表/状态标记按语义排除。静态扫描是类名启发式，不能替代真实挂载及计算样式核对。

## 五张壁纸 × 亮暗对比度

可复跑：`python3 openspec/changes/topos-desktop-ux-v6/assets/surface-unify/estimate-contrast.py`。读取实际 2560×1600 WebP，全图逐像素 sRGB alpha 合成后按 WCAG 相对亮度公式计算最低比值，比均值估算更保守；原始数值在 [contrast-estimates.json](../assets/surface-unify/contrast-estimates.json)。正文和次要 token 均使用不透明墨色，因此这两列相同；不包含局部旧透明文案、缩放、抗锯齿、自定义皮肤及字体字重的实机差异。

下表 37%（亮）/27%（暗）是与旧 R17 一致的**比较工况，不是当前默认设置**。当前 `resolveBackgroundComposition` 缺省 visibility 是 100%。

| 壁纸        | 模式  | 比较可见度 | 正文最低 | 次要最低 | 控件最低 | 100% 正文最低 | 100% 控件最低 |
| ----------- | ----- | ---------- | -------- | -------- | -------- | ------------- | ------------- |
| morning     | light | 37%        | 7.60     | 7.60     | 7.93     | 1.00          | 1.06          |
| morning     | dark  | 27%        | 9.19     | 9.19     | 9.59     | 1.00          | 1.10          |
| moon-forest | light | 37%        | 7.40     | 7.40     | 7.74     | 1.00          | 1.00          |
| moon-forest | dark  | 27%        | 9.19     | 9.19     | 9.59     | 1.00          | 1.10          |
| afternoon   | light | 37%        | 7.46     | 7.46     | 7.80     | 1.00          | 1.02          |
| afternoon   | dark  | 27%        | 9.19     | 9.19     | 9.59     | 1.00          | 1.10          |
| dusk        | light | 37%        | 7.49     | 7.49     | 7.82     | 1.00          | 1.02          |
| dusk        | dark  | 27%        | 9.24     | 9.24     | 9.64     | 1.01          | 1.11          |
| rain        | light | 37%        | 7.42     | 7.42     | 7.76     | 1.00          | 1.01          |
| rain        | dark  | 27%        | 9.21     | 9.21     | 9.61     | 1.01          | 1.10          |

比较工况均超过 4.5:1；100% 工况未达标。已把固定文字角色加深/提亮并去掉透明，而没有加实表面。**照片中同时有近黑和近白区域时，单一固定文字颜色不可能在全图都达到 4.5:1**；把亮色文字继续加深至纯黑，也无法在近黑区域达标。需要指挥裁决是否另做按局部背景自适应文字，或允许限制极端可见度；本片不擅自更改壁纸可见度、不恢复厚背景。

## 验证

- R17 先红后绿：新增控件 tint/自定义变量/模糊反例，旧实现 1 失败；加强检查并迁移后 `pnpm --filter @topos/tools exec vitest run --root .. tools/surface-backgrounds.test.ts`，3 通过。`node tools/check-surface-backgrounds.mjs`：222 CSS、0 违规。
- `pnpm --filter @topos/plugin-contract build`：通过，刷新本机公共契约构建产物供跨包测试使用。
- `pnpm --filter @topos/plugin-ui-api exec vitest run test/appearance-sync.test.ts`：2 通过。变异：跳过 control 角色同步，1 用例变红；恢复文件 SHA-256 前后均为 `128d4da62d43ceb9ac5386ab287e75e5a417dcdb10fae48f30ef860002ab4f1a`，恢复后重跑 2 通过。
- `pnpm --filter @topos/plugin-contract exec vitest run test/surface-bridge.test.ts`：7 通过。
- `pnpm --filter @topos/ui exec vitest run test/shared/theme/surface-config-provider.test.ts`：2 通过。
- `pnpm --filter @topos/app exec vitest run test/shared/theme/hotfix-wallpaper.test.ts test/shared/theme/background-composition.test.ts test/app/routing/plugin-surface-appearance-push.test.ts test/app/composition/media-effective-appearance.test.tsx test/app/composition/effective-wallpaper.test.tsx`：13 通过。

插件相关用例（均为 `pnpm --filter <包> exec vitest run <文件>`）：

| 包                               | 文件                                                                                          | 结果                 |
| -------------------------------- | --------------------------------------------------------------------------------------------- | -------------------- |
| @topos/plugin-app-theme          | `test/surface/appearance-choice.test.tsx test/package/standalone-surface.test.ts`             | 通过；5 passed (5)   |
| @topos/plugin-artifact           | `test/surface/library/integration/library-scope.test.tsx`                                     | 通过；4 passed (4)   |
| @topos/plugin-assistant-channels | `test/surface/ui/channel-settings.test.tsx test/surface/ui/connector-detail-overlay.test.tsx` | 通过；2 passed (2)   |
| @topos/plugin-automation         | `test/surface/ui/automation-pane.test.tsx test/surface/ui/automation-editor-dialog.test.tsx`  | 通过；13 passed (13) |
| @topos/plugin-calendar           | `test/surface/ui/calendar-page.test.tsx`                                                      | 通过；2 passed (2)   |
| @topos/plugin-mcp                | `test/surface/ui/mcp-secret-editor-interactions.test.tsx`                                     | 通过；2 passed (2)   |
| @topos/plugin-memory             | `test/public-surface.test.ts`                                                                 | 通过；4 passed (4)   |
| @topos/plugin-skill              | `test/surface/catalog-workflow.test.tsx test/surface/catalog-states.test.tsx`                 | 通过；5 passed (5)   |
| @topos/plugin-team               | `test/surface/agent-editor.test.tsx`                                                          | 通过；1 passed (1)   |
| @topos/plugin-trajectory         | `test/package/standalone-surface.test.ts`                                                     | 失败；1 failed       | 1 passed (2) |
| @topos/plugin-wiki               | `test/package/standalone-surface.test.ts test/package/surface-boundary.test.ts`               | 通过；4 passed (4)   |
| @topos/plugin-external-agent     | `test/monitor.test.ts`                                                                        | 通过；3 passed (3)   |

轨迹包失败根因：清单 protocol 已为 `1.12`，旧测试仍固定期望 `1.8`，两处均无本次 diff。本片不修改存量协议用例。记忆包既有 alias 重复与界面测试 antd addonAfter 弃用提示不影响退出码。

受影响包分别执行 `pnpm --filter <包> typecheck` 与 `pnpm --filter <包> lint`，全部退出 0（未运行全仓测试）：

- `@topos/app`：typecheck / lint 通过。
- `@topos/plugin-app-theme`：typecheck / lint 通过。
- `@topos/plugin-artifact`：typecheck / lint 通过。
- `@topos/plugin-assistant-channels`：typecheck / lint 通过。
- `@topos/plugin-automation`：typecheck / lint 通过。
- `@topos/plugin-browser-operation`：typecheck / lint 通过。
- `@topos/plugin-calendar`：typecheck / lint 通过。
- `@topos/plugin-contract`：typecheck / lint 通过。
- `@topos/plugin-document-render`：typecheck / lint 通过。
- `@topos/plugin-external-agent`：typecheck / lint 通过。
- `@topos/plugin-image-generation`：typecheck / lint 通过。
- `@topos/plugin-local-input`：typecheck / lint 通过。
- `@topos/plugin-mcp`：typecheck / lint 通过。
- `@topos/plugin-memory`：typecheck / lint 通过。
- `@topos/plugin-skill`：typecheck / lint 通过。
- `@topos/plugin-team`：typecheck / lint 通过。
- `@topos/plugin-trajectory`：typecheck / lint 通过。
- `@topos/plugin-ui-api`：typecheck / lint 通过。
- `@topos/plugin-web`：typecheck / lint 通过。
- `@topos/plugin-wiki`：typecheck / lint 通过。
- `@topos/ui`：typecheck / lint 通过。
- `@topos/tools`：typecheck / lint 通过。

`node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：`PASS check#r20261128093302722-2e1d5f tier=delta`，边界已确认，无 next。5 条 findings 均为 info 级 protected-paths 提示；本次没有修改这些提示中的清单或 control 文件。此通过不覆盖上述真机缺口与存量测试失败。

末轮检查曾因运行期间完成最后三处表面审计修订而被 Sumi 标记为输入变化、结果不可信（`r20261128093531134-bdac17`）；已按 next 冻结代码后重跑，最终结果见追加记录。

## 未完成与真机复核

1. 无浏览器计算样式和实现后截图：Vite 绑定 `127.0.0.1:5197` 返回 EPERM；Ego 创建空间成功，但启动浏览器失败（系统 XPC 连接无效，提示 Full Access），本环境审批策略 never，不反复重试。必须由指挥在真机读取 `.rows` 与卡片/输入框的 backgroundColor、borderColor、backdropFilter、boxShadow，再对照参考图。
2. 100% 可见度的全图对比度不达标；需要上述产品裁决。未把均值或比较工况冒充默认达标。
3. 亮暗 × 五张壁纸 × 100% 可见度、无壁纸、系统/应用减少透明，核对外观、首页输入、消息气泡、伙伴卡、插件/技能/自动化、抽屉内卡片；确认菜单/tooltip/弹窗不透正文，窄窗和焦点仍清晰。自定义皮肤及局部旧透明文字须另做实际对比度核对。
4. 轨迹包存量测试 1 项失败，不属于本片实现；提交/合并由指挥处理。

最终冻结源码后的 Sumi：`PASS check#r20261128093649990-8a5baa tier=delta`，无 next；`git diff --check` 通过，R17 再次扫描 222 CSS、0 违规。最终测试/格式修订后的 `@topos/tools lint`、相关 Prettier 检查与修改样式 ESLint 均通过。此处仅追加验证回执，未再修改源码。

## 追加 129–131 与指挥纠正（2026-11-28，覆盖首轮未完成项）

本轮从已合入 R18 的 `5d8b383aa` 开始，boundary confirm 成功，重新查询 task/context。事前看过用户129/130/131图，先在 design.md 记录追加裁决，再实现；壁纸滑块沿用设计包亮暗070的既有结构，在同一设置组增加上限说明。使用 systematic-debugging、impeccable、vercel-react-best-practices 与 verification-before-completion。未提交，未新增依赖或改 lockfile。

### 根因与实现

1. **129 浮层主题**：主 `AppProviders` 的纯 useMemo 在 React 渲染期读取 `getComputedStyle`，而根主题由随后 layout effect 提交，能复现“新 scheme + 旧 CSS 色值”的混合配置。现在主根也订阅根主题提交，复用公开 `useSurfaceAntdTheme`；配色不匹配时禁止读旧文档色值，提交后再解析当前角色。Surface Provider 快照包含根 inline 样式与减少透明标记，避免同 scheme 的表面覆盖被漏掉。React portal 保持 Provider，弹出组件统一取所属文档 body；AppModal/AppDrawer 显式配置同一 getContainer，主根与隔离根的 ConfigProvider 提供同一 getPopupContainer。主根已有 AppStatics 承接 Message/Notification/命令式确认，未引入脱离上下文的静态调用。Modal/Drawer/Popover/Dropdown/Select仍用高不透明 overlay，输入用 control，Tooltip 保留已有反色高对比语义。没有把截图假设当作唯一实机根因。
2. **130 命令分隔线**：直接发现 `.query:focus-within` 把底边换成 focus-accent；改用新公共 `--surface-divider`，与筛选行、底部栏同源。亮黑8% / 暗白8%，焦点不改变分隔线；输入自身不叠 outline/shadow。全仓 CSS 的边框/分隔线直接引用 foreground/currentColor 已迁到 border 角色，focus 保留独立语义；R17 加入文字通道边框扫描，223 CSS、0违规。内容图标的 SVG stroke/currentColor 不属于边框，没有误改。
3. **131 侧栏稳定**：平台通用 SidebarSections 的初始 data 是 null，重挂载时没有占位或跨挂载缓存。新增 WeakMap 按连接隔离缓存，再按工作区、owner、surface和读取方法分区；有缓存立即显示并后台刷新。读取依赖不再跟随每次现造的 surface 对象，普通路由选择不重复读取或替换节点。key 只有工作区和贡献身份，本来就不含 route，保留该隔离边界；真正重挂载也先消费对应缓存。连接改变即隐藏旧连接内容，晚到结果有清理保护。首次骨架与真实卡片使用**同一个 itemRow 类，height/min-height均64px**；首次失败在相同高度槽反馈，有数据时错误留在原卡片。选中/hover只画外层行，内部按钮透明规则提高到足以覆盖 antd 状态选择器的特异度，避免外矩形加内胶囊。
4. **协议纠正**：首轮把测试失败称作“存量”不准确。R15b为可选 `conversationMenu` 增加协议次版本1.12，旧字段仍保留、没有主版本断代；`manifest.ts:assertProtocolCoversDeclares` 明确拒绝“声明该字段但低于1.12”。轨迹 owner 使用该声明，所以精确期望更新到1.12；断言未放宽，2用例通过。
5. **R18 衔接**：保留技能抽屉固定头部/独立滚动正文/底部操作的三段结构、设置滚动布局与供应商 logo；不重写这些实现。浮层根继续 overlay，抽屉内选择块消费 control，内部技能卡仍消费 card。技能详情与阅读导航9用例通过。

### 可见度裁决与真实接线

普通卡片单独计算的上限是亮52%/暗45%；为了保护悬停、选中行上的正文，最终按四类表面共同最差值计算。五张实际2560×1600资源全图逐像素求最大合格整数百分比：

| 壁纸        | 模式  | 单张最大整数 | 统一上限 | 统一上限处最差正文比值 |
| ----------- | ----- | ------------ | -------- | ---------------------- |
| morning     | light | 47%          | 46%      | 4.7348:1               |
| morning     | dark  | 37%          | 37%      | 4.6404:1               |
| moon-forest | light | 46%          | 46%      | 4.5650:1               |
| moon-forest | dark  | 37%          | 37%      | 4.6404:1               |
| afternoon   | light | 46%          | 46%      | 4.6151:1               |
| afternoon   | dark  | 37%          | 37%      | 4.6404:1               |
| dusk        | light | 46%          | 46%      | 4.6377:1               |
| dusk        | dark  | 38%          | 37%      | 4.6705:1               |
| rain        | light | 46%          | 46%      | 4.5821:1               |
| rain        | dark  | 38%          | 37%      | 4.6549:1               |

因此统一上限为 **亮46%、暗37%**，最低分别为 **4.5650:1、4.6404:1**。上调一档时至少一张不满足4.5:1，故这是包含选中/悬停保护后的最大整数档。复算脚本与逐图结果：[visibility-limits.py](../assets/surface-unify/visibility-limits.py)、[visibility-limits.json](../assets/surface-unify/visibility-limits.json)。算法与现有媒体层一次sRGB alpha合成对应；没有加厚卡片背景，也没有修改用户已保存的原始选择。

共享数学与浏览器采样入口在 `@topos/ui/shared/theme/wallpaper-contrast` / `use-wallpaper-contrast`。自定义图片按有界256×256平均sRGB计算（透明像素先合成到对应主题底），再以WCAG公式搜索最大整数档；图片载入、切换、解码失败时先用上述保守上限，异步结果只作用于当前图片和当前配色。平均色工况不承诺自定义图片每个局部像素都达到4.5:1，自定义配色需真机复核实际墨色。

外观 owner 的 WallpaperVisibility 用 Slider显示真实上限，键盘提交经 `theme.media.configure` 保存当前配色对应值，并显示「为保证文字清晰，可见度已限制在 xx%」。BackgroundMedia也调用同一个数学入口，在真实合成入口夹紧已有高设置，避免只限制滑块。自定义视频按静态封面分析，未知资源保守回退。新增 `appearance.background` 投影的可选中性字段 `contrastMode: 'average'`：owner提供策略，平台不认识内置资源的身份；旧资源缺字段时按保守上限读取，未知策略拒收。没有新增RPC方法或协议主版本变化。

### 本轮验证与区分力

- UI主题回归先红：新 scheme 仍读取旧文档值的用例1项失败；修复后 `pnpm --filter @topos/ui exec vitest run test/shared/theme/surface-config-provider.test.ts test/shared/theme/wallpaper-contrast.test.ts` **7通过**。真实 AppModal portal 内的根类与输入角色随亮暗切换，不断言颜色字面量；数学用例验证上限达标且下一整数不达标。
- 侧栏回归先红：首次没有占位；修复后 `pnpm --filter @topos/app exec vitest run test/app/composition/sidebar-sections.test.tsx` **8通过**，覆盖缓存重挂载、节点不替换/不出现占位、占位与卡片同高度结构、连接和工作区隔离、晚到结果与失败重试。
- `pnpm --filter @topos/app exec vitest run test/app/composition/media-effective-appearance.test.tsx test/shared/theme/hotfix-wallpaper.test.ts test/features/preferences/model/background-resource.test.ts` **8通过**（2+3+3）；另跑 `test/app/composition/effective-appearance.test.tsx` **6通过**。
- `pnpm --filter @topos/plugin-app-theme exec vitest run test/surface/appearance-choice.test.tsx test/background-projection.test.ts` **4通过**；包含真实 Slider End键提交上限到 configure 端口、资源平均策略投影。
- `pnpm --filter @topos/plugin-trajectory exec vitest run test/package/standalone-surface.test.ts` **2通过**。
- `pnpm --filter @topos/plugin-skill exec vitest run test/surface/hub-detail.test.tsx test/surface/reader-navigation.test.tsx` **9通过**。
- `pnpm --filter @topos/tools exec vitest run --root .. tools/surface-backgrounds.test.ts` **4通过**；新增边框通道反例；命令分隔线用例曾检出底部栏仍使用另一角色，修正后通过。
- 变异：将 BackgroundMedia的Math.min改成Math.max，真实合成用例1项变红（期望0.37却得到1）；逐字节恢复，SHA-256前后均 `65b31444747063b139ba0a9d0b5fe193e91a529cd2e746ca130cb049a613c0c7`；恢复后相关用例通过。
- 受影响的 `@topos/app`、`@topos/ui`、`@topos/plugin-app-theme`、`@topos/plugin-automation`、`@topos/plugin-team`、`@topos/plugin-trajectory` 分别运行 typecheck/lint；`@topos/tools` lint与审计用例通过。中间复杂度/curly错误已修正，没有放宽规则。
- `pnpm --filter @topos/ui build` 通过，用于更新共享入口的本机跨包构建产物。未跑全仓测试。Sumi最终简报在本节末追加。

真机仍待验：129实际添加模型来源弹窗在亮暗切换及保持打开时的计算样式；130聚焦前后边线；131进入伙伴对话时的真实布局；五张壁纸×亮暗在最终上限的实际字形对比度、自定义图片解码与滑块提示，以及系统减少透明。沿用首轮已记录的沙箱浏览器/端口限制，没有冒充截图验收。

本轮冻结源码后的最终结果：`PASS check#r20261128103927073-c7a1df tier=delta`，边界已确认，无 next；5条均为 info 级既有 protected-paths 提示。本轮未修改这些清单/control文件。最终 `git diff --check` 通过；逐图 JSON 再校验10组最大档均达标、下一整数均失败、统一档取五图最小值。此处仅追加检查结果，未再改源码。真机点按上节交指挥复核。

## 弹窗内下拉点击回归修复（2026-11-28）

本轮仅修改 `@topos/ui` 的 AppModal 初始焦点逻辑，新增应用消费侧行为用例；`security-rule-create.test.tsx` 与 HEAD 无差异。没有修改 theme-popup-container、表面 token、Provider 挂载方式、测试指针检查或产品动画。工作区其余已有改动保持原样，不提交。

### 诊断证据

- 原安全规则文件单独运行：9项中4项失败，均为选项点击时 `pointer-events:none`。
- 实际组件渲染的DOM（jsdom，并非原生窗口截图）：Select下拉链为 dropdown → 普通div → body → html，祖先计算pointer-events均为auto。组件库 `@rc-component/trigger` 的 Popup只在 `!open` 时给下拉写入pointer-events:none，因此这是下拉已经关闭的结果，而不是父容器禁用了指针。
- 聚焦追踪捕获 `AppOverlay.tsx:focusModalContent` 在用户已经聚焦下拉触发器之后再次调用表单首个可编辑字段的focus。该异步入场回调会触发Select失焦关闭；EditorDialog自己已有的焦点保护发生在通用AppModal回调之后，保护得太晚。
- 新用例保留原生antd Modal/Drawer、Select/Dropdown/DatePicker和真实portal，只接管“入场完成”回调的触发时机。修复前Modal的三种控件稳定3项变红，显示焦点从实际触发器移到了首项；Drawer的三项原本可用。没有固定sleep、强制pointer-events:auto、关闭动画或绕过userEvent的指针检查。临时诊断脚本已移除。

### 产品修复

在通用初始焦点入口先检查：焦点已位于当前表单/底部操作区，或当前弹窗拥有已展开的浮层时，不再重新分配初始焦点。尚未交互的弹窗继续原来的默认初始焦点；只改变焦点所有权，不改变布局、配色或公开接口。真实控件指针交互用例覆盖Modal/Drawer × Select/Dropdown/DatePicker共6种组合；Select断言实际选中回调拿到目标值。

### 验证

- `pnpm --filter @topos/app exec vitest run test/shared/ui/popup-interaction.test.ts test/features/security/ui/security-rule-create.test.tsx test/shared/ui/editor-dialog-focus.test.tsx`：16通过；新用例类型/格式整理后再跑前两个文件，15通过，其中原安全9/9、新组合6/6。没有改原安全测试。
- 按本轮显式要求运行 `pnpm --filter @topos/app test`：**148文件、538用例全部通过**，包含原安全、新交互、原有初始焦点与画廊行为用例。
- `pnpm --filter @topos/ui test`：**6文件、18用例全部通过**。两个包的常规全量均没有同类失败；浏览器专用用例仍按各自配置单独排除，不把jsdom当真机命中测试。
- app/ui typecheck、ui lint及新增测试文件ESLint通过；`git diff --check`通过。中间新增测试的exactOptionalPropertyTypes/组件联合类型与curly错误已修正，没有放宽任何规则或断言。
- app全量日志含画廊NaN高度提示但退出0，本片不扩大修改布局；不把提示当作已诊断的存量问题。

Sumi最终检查结果在下方追加；真机对动画边界的点按复核仍由指挥执行。

本轮最终 Sumi：`PASS check#r20261128112811572-b196cf tier=delta`，无next；5条info级提示涉及既有protected-paths，本轮未改相应文件。最终diff空白检查通过。此处仅追加回执结果，不再修改源码。

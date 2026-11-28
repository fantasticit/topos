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

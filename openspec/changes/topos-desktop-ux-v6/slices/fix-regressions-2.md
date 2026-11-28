# 集成回归修复 2 实施回执

## 范围与设计依据

- 开工首步执行 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary confirm openspec/changes/topos-desktop-ux-v6/design.md`，返回「边界约定：已确认」。
- 本次仅修复指挥列出的回归。涉及场景：001 首页建议、014/017 供应商品牌与选择、021/022 模型组、139/140 用量来源图标，以及 168/170 本机配置保存、037/043/047 目录阅读安装流程的测试交互。此处表示回归修复范围，不宣称这些场景已完成全部真机验收。
- 界面恢复依据：已看场景 021 的亮暗图；首页按 `design.md`「R14a 追加」及既有 `r14a-design/home-addendum-{light,dark}.png` 恢复两个键盘可达的轻量操作。已看该亮暗初稿，不新造布局或引入样本数据。
- 未改任何守卫、断言预期、锁文件或依赖；未提交或推送。宿主生产代码最终无差异。

## 失败 → 根因 → 改法 → 证据

| 失败                                                      | 根因                                                                                                                                                                | 改法                                                                                                                                                                                                 | 证据                                                                                                                                                                           |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| tools TS2305：缺少 `unmanagedSurfaceBorders` 导出         | `.mjs` 已有实现与导出，配套 `.d.mts` 未同步                                                                                                                         | 补齐已有函数的类型声明，不改审计算法                                                                                                                                                                 | tools typecheck、lint 与表面审计 4 条通过                                                                                                                                      |
| 9 个 SVG 报路径不存在                                     | 9 个文件都在 `src/assets/providers/`；静态图只收集 TS/TSX/CSS/PNG/WebP，也不解析 Vite `?raw` 查询，因此不是资产丢失                                                 | 使用 Vite 静态 `import.meta.glob` 批量装配同目录许可 SVG，继续同步内联渲染与主题继承；不修改静态图守卫                                                                                               | 原品牌资产测试 11 条通过，逐个对照实际文件路径数据、viewBox，并拒绝脚本与外部资源；模块边界全部通过。许可声明与 MIT/Apache 全文仍在 `distribution/licenses/provider-branding/` |
| 导航访问 capabilities 私有模型；用量页未经声明依赖 models | 新接线绕开公开入口；用量页直接消费另一功能组件                                                                                                                      | 由 capabilities 模型公开入口导出既有 `PluginCatalogRow`；组合层注入来源图标渲染端口，用量页只消费自己的上下文                                                                                        | 模块边界 16 条通过，设置注册、用量范围与实际设置页相关用例通过                                                                                                                 |
| `ProviderChoices` 与 `contributed-providers` 循环         | 前者依赖后者导出的类型，后者运行时又导入前者                                                                                                                        | 将纯声明 `ContributedProvider` 移到 models/model，同功能 UI 单向消费；保留原类型再导出兼容现有调用方                                                                                                 | 含类型边与 CSS 的原静态无环断言通过，供应商实际保存 3 条通过                                                                                                                   |
| 首页找不到换批、隐藏操作                                  | `HomeSuggestions` 被简化为固定前四条，两个入口及轮换状态被误删                                                                                                      | 恢复 Shuffle/X 图标按钮及可访问名称、八条真实模板轮换和本机偏好保存；保存失败保留建议并显示错误                                                                                                      | 原 3 条用例通过，覆盖两批内容、回到首批、隐藏重挂、设置恢复及存储广播行为                                                                                                      |
| 远程草稿两个用例找不到保存按钮                            | R16d 改为「保存本机配置」，保存功能与修订校验均保留                                                                                                                 | 仅更新交互定位名称，不删除功能或数据用例                                                                                                                                                             | 2 条通过：编辑起点 revision 不随刷新漂移，保存冲突不关闭、不清空；任务重排不串存                                                                                               |
| 模型组找不到名称标签                                      | 标签存在；新建按钮因 `models.length === 0` 被禁用，未进入表单。编辑器原本明确允许保存空模型组                                                                       | 新建仅等待真实配置加载，不以候选模型数量阻止创建                                                                                                                                                     | 原用例通过：空成员组按 revision=4 提交、失败保留名称、成功重新读取真实列表                                                                                                     |
| Host 关闭竞态返回 `result: undefined`                     | `plugin-data-scopes` 与 `plugin-call-rpc` 循环加载下，提前的异步部分 mock 未接入真实调用；诊断确认进入 user 控制分支但未进入 mocked open/ready 屏障，实际未触发关闭 | 模块加载后用 spy 替换 open 入口，在真实 ready 句柄返回后执行真实关闭；额外断言屏障确实执行一次，保留 unavailable 与 handler=0。用真实 Host、临时数据目录直接构造夹具，移除与本用例无关的监听端口探针 | 修前可在无监听夹具复现 `result: undefined`；修后原生产实现 1 条通过。失效检查变异使同一用例重新失败，见下文                                                                    |
| 技能安装/卸载用例无法定位按钮                             | R18 安装改名「安装」，已安装状态为「已安装 · 卸载」；抽屉与确认框现在同时有取消按钮                                                                                 | 同步三阶段交互：阅读后安装、从已安装入口进入卸载确认、点击确认框唯一卸载操作                                                                                                                         | 3 条通过；保留安装前副本为零、实际正文一致、同一 user 范围副本安装后为一及卸载后为零等行为断言                                                                                 |

## 公共接口与接线

- `features/capabilities/model/index.ts` 新增既有 `PluginCatalogRow` 类型再导出，导航从公开入口读取。
- `SystemSettingsAccess` 新增可选 `renderSourceIcon(sourceKey: string | null, name?: string): ReactNode`；由 `AppSettings` 注入 models 的既有公开组件，`UsageTable` 与详情共用该端口。缺少注入时保留来源名称。
- models 内部新增纯模型类型文件 `model/contributed-provider.ts`；不改变 RPC、插件契约或存储结构。
- tools 声明文件同步已有导出，运行时接口无新增。

## 验证命令与结果

以下仅运行相关测试，未运行全仓测试。最终相关用例共 **52 条通过**：app 44、host 1、技能 3、tools 4。

```sh
pnpm --filter @topos/app test \
  test/package/module-boundaries.test.ts \
  test/features/preferences/application/home-suggestions.test.tsx \
  test/features/diagnostics/ui/remote-draft.test.tsx \
  test/features/models/ui/model-groups-page.test.tsx \
  test/features/models/ui/provider-logo.test.tsx \
  test/features/diagnostics/ui/settings-wire.test.tsx \
  test/features/diagnostics/ui/usage-sections.test.tsx \
  test/features/models/ui/contributed-provider.test.tsx \
  test/app/composition/settings-registration.test.tsx
# 9 文件，44 条通过
pnpm --filter @topos/host test test/plugin-call-scope-close-rpc.test.ts
# 1 文件，1 条通过；当前夹具无需监听端口
pnpm --filter @topos/plugin-skill test test/surface/hub-workflow.test.tsx
# 1 文件，3 条通过
pnpm --filter @topos/tools exec vitest run --root .. tools/surface-backgrounds.test.ts
# 1 文件，4 条通过
```

- `pnpm --filter @topos/app typecheck`、`pnpm --filter @topos/host typecheck`、`pnpm --filter @topos/plugin-skill typecheck`、`pnpm --filter @topos/tools typecheck`：全部退出 0。
- `pnpm --filter @topos/app lint`、`pnpm --filter @topos/host lint`、`pnpm --filter @topos/plugin-skill lint`、`pnpm --filter @topos/tools lint`：全部退出 0。
- `.agents/skills/impeccable/scripts/impeccable detect --json` 检查首页建议、局部样式、模型组页：返回 `[]`。
- `git diff --check`：退出 0。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：`PASS check#r20261128110905765-bc111f tier=delta`，无 next；仅提示集成基线的 5 条 protected-paths 信息，无本切片阻断项。

### Host 变异证据

临时将 `topos-plugin-runtime/src/scope.ts` 的 `assertActive` 失效分支条件改为 `false`，只运行关闭竞态用例：**1 条失败**，返回值从预期 unavailable 退化为 `result: undefined`。这证明修后的测试能识别关闭句柄仍被当作有效的错误。随后从原始字节备份还原，核对字节完全一致、Git 无差异，再复跑同一命令：**1 条通过**。没有保留运行时变异或诊断打印。

## 未完成项与指挥复验

- `test/cli/workflow-scaffold-wire.test.ts` 按指令不处理，也未运行。
- 无需新产品裁决。本次列出的测试失败均已处理；不宣称在线服务、供应商可达性或整套桌面 UX 验收通过。
- 原 Host `withHost` 夹具在沙箱中被监听端口探针阻断；本用例不需要监听，改为真实 Host 直接构造后已在本机执行通过。指挥可用上方同一命令复跑；本切片没有遗留必须监听端口的新增用例。
- 真机仍需核对首页四条建议与两个操作在亮暗/窄窗/键盘下可达、隐藏后设置恢复，以及无模型时创建空模型组后的焦点、失败保留与返回。来源图标在供应商页和用量页的实际打包显示、原生材质也需集成真机复核；本次图稿对照、jsdom 和检测器不能替代真机截图。

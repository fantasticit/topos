# UX v6 汇聚修复回执

## 根因记录（修复前）

- F1：来源端 `skill.reference.add` 调用定义端 peer，定义端运行时又调用来源端 peer；两个 manifest 都声明可选依赖，真实发行图仍按边检测成环。保留来源端 → 定义端声明（`^0.0.1`），改由来源端通过公开引用契约发送固定正文快照；定义端只消费自己保存的快照，不再反向调用。旧的无快照引用显式提示重新添加，不静默忽略。
- F2：静态扫描路径、应用标识与配置字段映射硬编码于平台，平台中立与品牌门禁均复现失败。
- F3：模块审计实测 77 项导入违规、1 份孤立 CSS、2 个类型环；违规来自绕过功能公开入口、层级反向依赖与资源导入方式。
- F4：维护闸将整个数据根上的事务与独立读取串行化，暂停规则审计时读旧状态被同一闸阻断；此外只读 list 会创建参与者文件。宿主启动审计与导入恢复未归入关闭等待。

以下记录已实施修复与可复核结果；原清单的两项争议已由指挥裁决，仍有环境待验项，不宣称全量回归通过。

## F1：发行依赖与固定引用

### 证据 → 修复

- 汇聚代码曾加入“可选依赖只作为排序偏好”的环检测放宽。先恢复 `main` 的 `dependency-graph.ts` 与原测试（当前相对 `main` 两文件无差异），再运行新增真实发行用例：desktop/cli 两条均因 skill ↔ team 成环失败。
- 删除定义端对来源端的 manifest 依赖；来源端保留 `^0.0.1` 的可选依赖。来源端添加引用时传入 `{ digest, body }` 快照；定义端按固定摘要及 1 MiB 上限验证、独立保存并消费，不再反向调用 peer。旧记录缺快照时要求移除后重添，不静默丢引用。
- 定义端缺席仍由来源端的既有 peer 降级返回可操作错误；来源端缺席后，已保存引用仍可解析。独立克隆流程未改，原 copy-control 行为用例继续覆盖独立身份。
- 团队入口精确贡献表缺少已声明并实际注册的诊断项，补入该项的精确预期；没有删除或放宽贡献断言。

### 区分性验证

- `pnpm --filter @topos/plugin-team exec vitest run test/plugin-entry.test.ts test/node/definition-reference-control.test.ts test/node/definition-reference-runtime.test.ts`：8/8。
- `pnpm --filter @topos/plugin-skill test test/copy-control.test.ts`：17/17。
- `pnpm --filter @topos/plugin-acceptance exec vitest run test/package/distribution-catalog.test.ts test/host/skill-definition-reference-wire.test.ts test/prompt/assembly-matrix.test.ts`：15/15（其中 F1 目录与引用 3 条，提示词矩阵 12 条）。引用接线断言添加时模型请求为空、停用来源后固定正文不变、执行正文进入模型请求和会话日志、撤销后不再带入。
- `pnpm --filter @topos/plugin-runtime test test/dependency-graph.test.ts`：6/6。
- 三包 `@topos/plugin-team`、`@topos/plugin-skill`、`@topos/plugin-runtime` 的 `typecheck`、`lint`、`build` 均退出 0。重建后 `pnpm --filter @topos/plugin-acceptance exec vitest run test/catalog/full-activation.test.ts`：3/3；Vite 输出缺失 sourcemap 和依赖 `use client` 警告，不影响退出码。
- 变异：恢复定义端反向 manifest 依赖，真实发行用例 2/2 变红；逐字节还原 manifest 后目录用例恢复绿。另对无快照旧引用、快照摘要不一致和超限做拒收断言。

## 其余根因：提示词变量提供方漏接矩阵

- 新增宿主偏好模板要求 `userTaskPreferences`；实际 `withPreferenceWiring` 提供，静态矩阵只调用 core 的变量提供方，复现 desktop 的 1 条 `MISSING_VAR`。
- 抽出 `taskPreferencePromptVars`，运行接线与矩阵均消费该纯函数；矩阵的缺变量和正文断言原样保留。
- 上述提示词矩阵 12/12；`pnpm --filter @topos/host test test/task-preferences.test.ts test/preference-claim.test.ts`：4/4。

## 指挥裁决与既有问题（2026-11-26 续办）

1. `workflow-scaffold-wire` 引用的 `topos-cli/test/commands/scaffold.test.ts` 在 HEAD 与 main 均不存在。指挥确认 main 同样失败，属于既有问题，本轮不处理。未伪造测试文件，未修改该守卫。
2. 消息渠道配置恢复 `settingsPlacement: plugin`，删除 pane 专用 settingsGroup/description 字段，不增加 route/pane。按既有目录→配置目标→PluginConfigPage→PluginSettingsShell 机制进入设置壳；导航标题优先取设置贡献的 title，只有纯模型配置才回退能力块标题。平台代码没有写入插件 id、显示名或特判。

原 bundled-config-surfaces 守卫未改：修复前 1 红 4 绿，修复后 5/5。新增中性 app 行为用例在修复前因不能通过贡献标题找到导航失败；修复后覆盖配置目标身份、选中栏目、真实承载参数、返回和隐藏状态。真实渠道清单经官方解析器与 app 目录投影生成一项配置目标，输出设置标题“消息渠道”、slot=settings、placement=plugin、routeCount=0；该探针不启动外部渠道服务。

## F3：app 模块结构

- 证据：原模块审计 77 项导入违规、孤立 `preference-form.module.css`、`AppSettings ↔ preference-pages` 与 `settings-nav ↔ settings-registry` 两个类型环。
- 修复：共享设置契约下沉 `shared/lib/settings-page.ts`；设置参数独立；纯目录/配置/安装类型与解析归 model；外部消费者经功能公开入口；真实 HostBridge 契约与实现分离；原生文件/状态窗操作集中在原有 desktop-system 适配器。共享 JsonFileInput 通过 provider 接收真实原生读端口，保留原包装兼容；快捷键初始化和工作区操作由 app 组合注入；隐私容器提取但保持原 DOM 属性及 class。
- 资源：SVG 使用 Vite 资源 URL；许可通过 eager raw glob 从唯一 TXT 同步内嵌，未增加网络读取。删除无真实使用者的旧 CSS。没有修改模块审计、分层规则、依赖或产品布局。
- 主会话新鲜复核：`pnpm --filter @topos/app exec vitest run test/package/module-boundaries.test.ts`：16/16。
- 相关组合命令：`pnpm --filter @topos/app test test/package/module-boundaries.test.ts test/app/composition/settings-registration.test.tsx test/app/composition/settings-contribution-navigation.test.tsx test/app/composition/task-status-window.test.tsx test/features/capabilities/model/plugin-install-flow.test.ts test/features/capabilities/ui/plugin-management-wire.test.tsx test/features/preferences/data/desktop-shortcuts.test.ts test/features/diagnostics/data/system-port.test.ts test/features/diagnostics/application/use-system-resource.test.tsx test/features/diagnostics/ui/settings-wire.test.tsx test/features/models/ui/task-model-picker.test.tsx test/features/models/ui/models-settings-page.test.tsx test/platform/desktop/json-file-input.test.tsx test/platform/desktop/status-window.test.ts test/features/preferences/ui/preference-runtime.test.tsx`：15 文件 41 条通过；另 `test/features/capabilities/application/use-plugin-resource.test.tsx`：2/2。以实际日志 `/tmp/f3-tests-final.log` 的文件路径为准。
- app `typecheck`、`lint`、`build` 均退出 0；三份字体许可逐字与源 TXT 相同，四份构建 SVG 与原图内容一致。
- 变异：共享输入组件卸载/切换时不再递增代际，使原有迟到回填用例失败 1 条；逐字节还原后两条恢复通过。

## F4：存储并发和宿主生命周期

- 证据：home 全局独占闸使暂停审计的规则事务阻断独立读取；纯 `docs.list('')` 自造 participant；宿主关闭未等待启动审计清理与导入恢复，立即删除 home 的无端口探针 3/3 出现晚到恢复告警。
- 修复：普通访问共享本地 epoch，整批仍持原跨进程文件锁；维护通过独占队列排空普通访问。纯 DocStore 读取不登记持久 participant，写与事件访问仍登记并检查 active journal/墓碑。普通事务向维护隐式升级明确拒收；`LocalHistoryMaintenancePort.runExclusive<T>` 提供显式维护入口，宿主 `exclusivePlan` 先取得维护独占，再进入文档事务，覆盖选择重验、执行、备份、恢复和回执。
- 生命周期：host-wiring 持有启动任务，dispose 在释放 process 前等待审计和导入恢复；保留原失败反馈，不添加重试/sleep/超时放宽。
- `pnpm --filter @topos/core exec vitest run test/store/local/maintenance-access.test.ts test/store/local/history-maintenance.test.ts test/store/local-doc-exclusive.test.ts`：13/13。
- `pnpm --filter @topos/host exec vitest run test/storage/history.test.ts test/startup-disposal.test.ts test/plugin-install-rpc.test.ts test/plugin-management-drafts.test.ts`：14/14。
- `pnpm --filter @topos/plugin-external-agent exec vitest run test/node/cli-command.test.ts`：原断言不改，8/8。
- core `typecheck`、`lint`、`build` 与 host `typecheck`、`lint` 均有本次退出 0 证据。
- 五处独立变异：普通共享改回独占 → 1 红；移除文档阻写检查 → 2 红；移除关闭等待 → 2 红；允许隐式升级 → 1 红；移除宿主外层维护独占 → 3 红。每处均 finally 逐字节还原，最终上述 core/host 27 条恢复绿。
- 局限：既有真实跨进程文档锁、恢复、墓碑与存活 participant 用例通过；未新增完整的多进程 epoch/维护 IPC 交错测试，不能宣称穷尽该交错。原 `security-governance` 需要监听端口的夹具仍待指挥实机复验。

## F2：平台中立的静态导入

- 证据：原 neutral-vocabulary 与 shell-brand-neutrality 两条失败准确命中宿主枚举、路径、字段映射、测试和 UI 品牌表。
- 修复：具体应用适配归 `distribution/topos-model-import-sources.json`；平台仅包含有限静态声明 schema、安全文件读取、字段映射、扫描协调与确定位置加载器。表可收紧 4 MiB/50 项硬上限，不能放宽；不求值 helper 或动态认证，不联网、不启动客户端。主配置存在时不读备用 opaque 格式，保留原行为。
- 真实接线：RPC 从可信 home/env 加载表，调用扫描器；预览继续走既有 ModelExchange 并在确认前实读重验主配置、辅助认证及原本缺失文件。UI 消费 `sourceLabel`。host build 校验唯一表并复制进 dist；实际 stageSidecar 与独立 cwd 子进程验证分发资源可读，删除资源明确失败，不回搜仓库。
- 内部接口：`scanLocalModelSources(context, exchange, sources)`；来源 id 改为 string、结果新增 `sourceLabel`、摘要协议为 string。未新增 RPC 方法、依赖或包导出。
- `pnpm --filter @topos/host exec vitest run test/local-model-import.test.ts test/model-exchange.test.ts test/model-management.test.ts`：15/15。
- `pnpm --filter @topos/plugin-acceptance exec vitest run test/host/local-model-import-distribution.test.ts test/package/platform-neutral-vocabulary.test.ts test/package/shell-brand-neutrality.test.ts test/package/platform-test-tree-isolation.test.ts`：19/19。
- `pnpm --filter topos-desktop exec vitest run test/sidecar-bundle.test.ts -t '静态配置来源资源随宿主进入独立包'`：1/1，另 41 条未选；不是全包验收。
- host `typecheck`、`lint`、`build` 与 acceptance `tsc --noEmit` 均退出 0；格式与 diff 检查通过。
- 变异：用原始读取值替代确认前实读，使主配置变化、辅助认证变化两条失败；finally 逐字节还原，后续 15 条 host 回归通过。

## 场景、公共接口与未验范围

本片修复汇聚回归，没有新增产品场景或改布局；影响场景 138（本机模型导入）、既有设置/文件选择/隐私及状态窗、技能引用与存储维护接线。已人工看过原设计包亮/暗 `138` 图，未搬入样本。F3 提取前后 DOM 属性及 class 保持，静态资源核对不冒充真机验收。

除 F1/F2/F4 所述接口外，结构迁移的公开面包括共享设置契约、共享 JsonFileReaderProvider、唯一 HostBridge 契约、功能公开 barrel、PreferenceRuntime 的快捷键初始化端口、SystemSettingsAccess 的随包许可目录及 WorkspaceCenter 的窄操作端口；实际 app 组合根已接线，旧适配入口保留明确兼容转出。

待指挥在可监听端口环境复验：原清单全部 CLI 外部运行、宿主外部输入/委派/召唤/停用恢复用例与 `security-governance.test.ts`；本机一次尝试已被端口探针阻断，不反复重试，不把无端口替代测试当原用例通过。`plugin-install-rpc` 已在沙箱 3/3 通过；跨目录临时 home 关闭探针只支持生命周期根因，未捕获指挥原次审计清理异常的唯一 syscall。

待真机：本机扫描状态/确认、窄窗与亮暗；原生文件选择/保存权限及落盘；多屏状态窗返回任务；主窗/状态窗隐私遮罩焦点与恢复。范围外原生项未实现。没有 commit/push，没有修改 lockfile 或新增依赖。

## Sumi 状态

已首步登记已确认边界，并使用 task/context。第一次 `sumi run check` 因运行期间本回执仍在写入而被输入漂移保护停止，按简报在全部改动完成后重跑；这次停止不计通过。完整重跑 `node ./node_modules/@fantasticit/sumi/dist/bin.js run check --tier delta --base 76b54dbee9622bef9e8e22b5dbdb903d765408e2` 返回 `PASS`、退出 0，无 next；仅列 5 项 protected-paths 的 info，其中包含集成分支原有 control/manifest 变更，未为通过而更改门禁。Sumi 通过不替代端口/真机验收；两项争议按上文指挥裁决处理。

补充包级检查：`pnpm --filter topos-desktop typecheck`、`pnpm --filter topos-desktop lint`、`pnpm --filter @topos/plugin-acceptance lint`、主会话最终 app `typecheck`/`lint` 均退出 0。最终 `git diff --check` 无输出；锁文件与所列模块/平台/品牌/配置/CLI 守卫均未改。

## 本次续办验证

- `pnpm --filter @topos/plugin-acceptance exec vitest run test/package/bundled-config-surfaces.test.ts test/package/bundled-manifest-contract.test.ts test/package/config-surface-neutrality.test.ts test/package/platform-neutral-vocabulary.test.ts`：4 文件 19/19，包含原守卫 5/5。
- `pnpm --filter @topos/app exec vitest run test/app/composition/plugin-config-navigation.test.tsx test/app/composition/settings-contribution-navigation.test.tsx test/app/composition/settings-registration.test.tsx test/package/module-boundaries.test.ts`：4 文件 21/21。
- `pnpm --filter @topos/plugin-assistant-channels exec vitest run test/plugin-entry.test.ts test/surface/surface-service.test.ts test/surface/ui/channel-summary-settings.test.tsx`：3 文件 4/4。
- app、渠道插件的 `typecheck` 与 `lint` 均退出 0。没有提交、修改 lockfile、新增依赖或修改守卫；原端口/真机待验范围不变。
- 续办完成后重新执行 `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：`PASS`，退出 0、无 next，仅 5 项 protected-paths 的 info。回执更新后再固定文件重跑，不使用此前 PASS 冒充本次结果。

## 最后两项实机回归：修复前根因记录

指挥实测 app 276/276、team 673/673、external-agent 全过；本节处理余下两项，继续忽略已裁决的 workflow-scaffold-wire 既有问题。

- 引用边界：真实跨插件守卫复现 1 红 19 绿。F1 删除 team→skill manifest 依赖后，`definition-reference-store` 仍以固定来源包名校验 providerId，构成无声明的反向知识依赖；不能仅恢复 manifest 或改守卫。
- 自动归档：原 S8 用例复现 1 红 1 绿。无端口诊断显示独立 scanCandidate 能取得候选，但在归档文档事务内重验抛 `WRITE_CONFLICT`，栈从 scanCandidate 的 snapshot 进入 maintenance-gate 的共享→维护升级拒收。回执为 archived=0、retained=0、failed=1。归档源码本身未被上轮修复更改，触发点是 F4 新增升级拒收后，未为自动归档这个既有调用者补外层维护独占；history-plan 已补但 auto-archive 漏接。这是上轮修复接线遗漏。

### 修复与区分性验证

- 引用来源：删除固定来源包常量，providerId 作为来源方写入的记录身份参与引用身份计算和持久化；添加时从 `PluginControlContext.peerCaller.id` 取得宿主签发身份并传入解析器，来源不一致返回 `REFERENCE_SOURCE_MISMATCH`。真实添加入口已有 peerOnlyControls 保护，不接收参数伪造调用方身份；读取旧记录只解析既有身份，不反向查询或执行来源。新增通用来源用例验证另一合法来源可添加、伪造其他来源被拒绝且不落盘。manifest 仍只有来源端→定义端的单向依赖，未恢复反向依赖或改守卫。
- 自动归档：每个候选在归档标记的文档事务之前，先通过既有 `LocalHistoryMaintenancePort.runExclusive` 取得维护独占；策略修订、停止状态、候选指纹重验与归档写入仍在同一原子范围内。不移除升级拒收、不放宽闲置条件、不修改原用例或超时。再次核对 scanCandidate 全部调用者：公开扫描在文档调用退出后取快照，history-plan/history-startup 已有外层维护租约，此次补齐 auto-archive。
- 无新增 RPC、包依赖或 manifest 依赖；解析器内部增加可选 callerId 参数，仅添加路径传入，持久读取保持兼容。产品界面、文案与既有协议未变化。

修复前：原跨包边界文件 1 红 19 绿，原 auto-archive 文件 1 红 1 绿；新增来源身份用例在旧实现失败。修复后的新鲜定向命令：

| 命令                                                                                                                                                                                                    | 结果                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `pnpm --filter @topos/plugin-acceptance exec vitest run test/package/plugin-cross-package-boundary.test.ts test/package/distribution-catalog.test.ts test/host/skill-definition-reference-wire.test.ts` | 3 文件 23/23，原边界守卫 20/20，真实发行图无环且真实引用接线成立 |
| `pnpm --filter @topos/host exec vitest run test/storage/auto-archive.test.ts test/storage/history.test.ts test/startup-disposal.test.ts`                                                                | 3 文件 9/9，原归档用例 2/2，含用户恢复后重算闲置期及关停不再归档 |
| `pnpm --filter @topos/plugin-team exec vitest run test/node/definition-reference-control.test.ts test/node/definition-reference-runtime.test.ts test/plugin-entry.test.ts`                              | 3 文件 9/9                                                       |
| `pnpm --filter @topos/host typecheck` / `lint` / `build`                                                                                                                                                | 均退出 0                                                         |
| `pnpm --filter @topos/plugin-team typecheck` / `lint` / `build`                                                                                                                                         | 均退出 0                                                         |

变异验证（均 finally 逐字节还原，并重跑上述绿色组合）：

1. 将自动归档的外层维护独占替为普通异步调用，原 auto-archive 闲置归档用例准确变红 1 条（另一条通过），日志 `/tmp/ux6-last-mut-archive.log`。
2. 去掉真实 handler 向解析器传递 `peerCaller.id`，来源身份伪造用例准确变红 1 条（其余 5 条通过），日志 `/tmp/ux6-last-mut-provider-caller.log`。

两个指定原文件与所有相关组合均通过，不将指挥提供的全包实测结果冒充本轮沙箱全量结果。workflow 既有问题继续忽略；不提交、不改锁文件、不改守卫。

本次最后两项修复的 `node ./node_modules/@fantasticit/sumi/dist/bin.js run check` 已返回 `PASS`、退出 0，无 next；仅原有 5 项 protected-paths info。回执更新后再以固定文件完整复跑，不使用先前轮次的 PASS 替代本轮结果。

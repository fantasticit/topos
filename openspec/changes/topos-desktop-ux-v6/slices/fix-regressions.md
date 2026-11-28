# 集成回归修复回执

## 自动化界面修复前的设计依据

- 场景 049：已看图对照设计包 `assets/v6/frames/light-049.png`、`dark-049.png`。原型在任务内容下方只有一个模型选择入口。
- 本次只撤掉 R11c 页面级缺模型提示中的重复按钮；保留真实无模型说明、共享模型选择器提供的「配置模型」动作、创建禁用与本机脚本路径。既有图稿作为事前视觉依据，不新增布局、样式或动效。
- 亮暗、窄窗与键盘焦点由指挥真机核对；测试继续通过唯一配置入口验证回调与禁止提交。

## 失败 → 根因 → 改法 → 证据

| 失败                                      | 根因                                                                                         | 改法                                                                                                                                             | 证据                                                                                    |
| ----------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| 目录解析拒收 `connection`、`network`      | 目录的允许字段与契约重复；转换时也手抄字段，既拒收又丢声明                                   | 契约公开导出 `DECLARATION_KEYS`；目录组合自身键并按契约字段转发                                                                                  | 新增完整往返用例覆盖网络、连接及 `declares.modelProviders`；先红后绿；runtime 25 条通过 |
| 提供方激活、control/embedded 验收连带失败 | 验收的根包别名把公开子路径解析成了 `src/index.ts/connectors`                                 | 补公开子路径源码映射；不改守卫、断言、超时或筛选条件                                                                                             | provider/full-activation/embedded/control 四文件 10 条全部通过                          |
| 5 个纯 Node 依赖闭包用例失败              | 连接器新增真实导入后，发行选择 `topos.runtimeDependencies` 未包含已声明的依赖                | 5 个连接器将既有依赖加入发行选择；未新增 npm 依赖、未改 lockfile                                                                                 | 原 5 条 `ERR_MODULE_NOT_FOUND`；闭包全文件复跑 47/47 通过                               |
| app 模块边界与另一条失败                  | 实际为 10 处越层与 3 组类型/运行时循环                                                       | 对话上下文、会话解析、模型判据经公开入口；集合位置由 app 注入；首页偏好由 app 装配数据端口；导航位置和嵌入模块类型独立；顶栏只声明实际需要的输入 | 模块守卫 16/16；连同解析、导航、偏好、集合交互共 29 条通过；守卫原文未改                |
| host 真实后台启动                         | 原目录解析问题由共享修复覆盖；本地复跑随后被监听 `EPERM` 挡住                                | 不在缺少证据时更改启动逻辑                                                                                                                       | 该文件 3 条可在沙箱运行的用例通过；真实启动 1 条待沙箱外复验                            |
| host `plugin.list` 形状                   | R13 已公开 `connection` 配置声明，无凭据值、包路径和可执行入口                               | 精确期望增加默认 `{ kind: 'none' }`；原无路径断言保留                                                                                            | 源码按静态公开契约投影；两条 RPC 用例被端口锁探测挡住，待外部复验                       |
| 默认伙伴的入口数                          | `c7e92d7b3` 明确新增独立管理入口；新建与管理输入分别为 `create`、`list`                      | 精确核对两个键及动作目的，不只把数量改为 2                                                                                                       | 首次初始化、重开固定会话、归档不复活、两个动作的原用例通过                              |
| 技能注册 60 vs 48                         | R13 新增 12 个来源控制，旧精确列表未更新                                                     | 补齐精确注册列表；增加分类/详情/版本/连接测试的公开控制行为用例                                                                                  | 注册与来源控制、协议适配、校验、界面工作流共 20 条通过                                  |
| 自动化重复配置按钮                        | 页面缺模型状态与共享模型选择器各提供一个相同动作                                             | 删除页面级重复按钮，保留说明与共享入口                                                                                                           | 原失败用例不改，2/2 通过；唯一按钮调用配置回调，缺模型时不提交                          |
| `expected 1 to be 0`（CLI 只读主运行）    | 已另取证：`sandbox-exec: sandbox_apply: Operation not permitted`，工具未执行后运行按契约失败 | 不修改实现或断言，不关闭沙箱                                                                                                                     | 临时仅输出既有运行日志，得到退出码 71、`sandbox-runner-failure`；诊断改动逐字节还原     |
| `revoke` / `dispose` 次生异常             | 原目录准备失败导致清理时没有实例                                                             | 不修改清理断言来掩盖准备错误                                                                                                                     | 本轮完整日志中未再出现该两类异常；不以此声称所有宿主用例已通过                          |
| CLI scaffold ENOENT                       | 缺少既有测试路径；用户已确认主干即失败                                                       | 不纳入本次修复                                                                                                                                   | 完整复跑仍失败，保留给指挥处理                                                          |

## 公共接口与作用域

- 新增包级公开导出：`@topos/plugin-contract` 的 `DECLARATION_KEYS`。`modelProviders` 位于 `declares` 内，已随完整声明往返，无新增顶层字段。
- app 对话 feature 从既有公开入口导出顶栏、输入工具栏及消息上下文；data 入口补导出 `asSession`；models/model 入口补导出 `MAIN_MODEL_REQUIREMENTS`。没有新增宿主 RPC。
- `PluginCollectionPageProps.location` 是可选导航端口，由 `AppPanes` 绑定 `platform:catalog`，继续与全局前进/后退共用状态。
- `HomeSuggestionsProvider` 接收 `HomeSuggestionsStore`；本机适配器由 `App` 注入。存储键、事件和数据不变，重挂与跨窗口行为有原行为用例覆盖。
- 两个新文件只保存导航与嵌入模块类型，切断反向类型引用；业务行为、主题与平台/插件所有权未改变。
- 5 个连接器只更新发行依赖选择；验收配置只补正确公开子路径映射，不修改任何边界守卫或通过条件。

## 技能新增注册的接线核对

- `sources/sources.save/secret/test`：来源管理器；`list/categories`：目录加载器；`versions/preview/install/uninstall`：详情与安装动作；`installed`：集合状态刷新。来源保存、凭据、浏览、安装、卸载与作用域均有真实控制或界面行为用例。
- `skill.hub.detail` 保留为已公开的独立查询契约；目前产品详情界面通过 `preview` 获取包和详情，**没有单独直调该查询**。本次新增用例验证它可经公开控制分发；未为凑调用者添加重复网络请求。是否退役该独立查询需指挥裁决，本次不擅自删除公开接口。

## 已执行验证

| 命令                                                                                                                                                                                                                                               | 结果                                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @topos/plugin-runtime exec vitest run test/bundled-catalog.test.ts test/workspace-catalog.test.ts test/connection-activation.test.ts test/bundled-loader.test.ts`                                                                   | 4 文件，25 条通过                                                                                                                                                                       |
| `pnpm --filter @topos/app exec vitest run test/package/module-boundaries.test.ts test/features/preferences/application/home-suggestions.test.tsx test/app/shell/use-navigation-history.test.tsx test/app/composition/resolve-conversation.test.ts` | 4 文件，26 条通过                                                                                                                                                                       |
| `pnpm --filter @topos/app exec vitest run test/features/capabilities/ui/plugin-management-wire.test.tsx`                                                                                                                                           | 3 条通过                                                                                                                                                                                |
| `pnpm --filter @topos/plugin-companions exec vitest run test/default-companion.test.ts`                                                                                                                                                            | 1 条通过                                                                                                                                                                                |
| `pnpm --filter @topos/plugin-skill exec vitest run test/plugin-entry.test.ts test/hub.test.ts test/hub-adapter.test.ts test/hub-validation.test.ts test/surface/hub-workflow.test.tsx`                                                             | 5 文件，20 条通过                                                                                                                                                                       |
| `pnpm --filter @topos/plugin-automation exec vitest run test/surface/ui/automation-editor-dialog.test.tsx`                                                                                                                                         | 原 2 条通过                                                                                                                                                                             |
| `pnpm --filter @topos/plugin-acceptance exec vitest run test/catalog/provider-lifecycle.test.ts test/catalog/full-activation.test.ts test/catalog/embedded-surface-entry.test.ts test/catalog/control-contract.test.ts`                            | 4 文件，10 条通过                                                                                                                                                                       |
| `pnpm --filter @topos/plugin-acceptance exec vitest run test/catalog/runtime-dependency-closure.test.ts`                                                                                                                                           | 47 条通过，包含原失败 5 个连接器的纯 Node 加载                                                                                                                                          |
| `pnpm --filter @topos/host exec vitest run test/deferred-plugin-providers.test.ts test/plugin-catalog-rpc.test.ts`                                                                                                                                 | 3 条通过、3 条受端口限制；后两条未进入投影断言                                                                                                                                          |
| `pnpm --filter @topos/plugin-acceptance exec vitest run`                                                                                                                                                                                           | 已完整执行：197 文件中 104 通过、93 失败；805 条中 508 通过、294 失败、3 跳过。此次运行在目录解析修复后、后续依赖及映射修复前启动；随后仅定向复验实际修复项，不将旧全包统计冒充最终通过 |
| `pnpm --filter <包> typecheck`、`pnpm --filter <包> lint`                                                                                                                                                                                          | app、plugin-contract、plugin-runtime、host、plugin-companions、plugin-skill、plugin-automation、plugin-acceptance 及改动的 5 个连接器全部通过                                           |
| `pnpm --filter @topos/plugin-contract build`                                                                                                                                                                                                       | 通过；刷新供跨包 typecheck 使用的新增公开导出声明，未修改受控构建产物                                                                                                                   |
| `.agents/skills/impeccable/scripts/impeccable detect --json packages/topos-plugin-automation/src/surface/ui/AutomationEditorDialog.tsx`                                                                                                            | 输出 `[]`                                                                                                                                                                               |
| `git diff --check`                                                                                                                                                                                                                                 | 通过                                                                                                                                                                                    |
| `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`                                                                                                                                                                                      | `PASS check#r20261128051640432-83cf9a tier=delta`，边界已确认；仅 5 条 info，无 next。最终回执更新后复跑同样通过：`PASS check#r20261128052042189-a9f252 tier=delta`，退出码 0，无 next  |

### 变异检验

目录往返新增用例在修复前失败于未知字段；修复后通过。随后刻意让转发丢弃 `network`，仅跑该用例，**1 条失败、8 条未选**；文件按保存的原始字节还原，SHA-256 比对一致，最终 runtime 25 条通过。临时提供方诊断和只读运行诊断同样逐字节还原，未留在测试或守卫中。

## 外部复验与未完成项

1. 指挥在无本会话限制的环境执行上述 host 两文件命令，以及 `pnpm --filter @topos/plugin-acceptance exec vitest run`。249 个失败条目明确为端口锁探测失败；另外有直接 `listen EPERM`、外部进程失败与轮询超时。逐文件处理状态列在下表，未定位到独立代码根因的项不宣称已修复。
2. CLI 只读运行已证实嵌套沙箱不可用；文档渲染与子代理失败也涉及实际受限进程，仍须外部复验，不能仅按相似症状认定都由同一环境原因造成。
3. 场景 049：真机检查亮/暗、窄窗、Tab 焦点顺序及唯一配置入口；首页隐藏偏好在实际 app 重启后保持；集合详情的前进/后退、会话顶栏与输入扩展保持原行为。未产出真机截图，不宣称视觉验收完成。
4. `skill.hub.detail` 独立查询的长期保留/退役需指挥裁决；主干 scaffold 缺失不属本切片。未提交、未推送、未新增依赖、未改 lockfile；原有三个未跟踪验收临时目录保留。

### 完整验收失败逐文件登记

这里是完整复跑的失败文件账本，包含 setup 失败；已修复项有后续定向通过证据，受环境影响或尚未充分定位的文件保留外部复验状态。

| 失败文件（相对 plugin-acceptance）                                  | 处理状态                                                |
| ------------------------------------------------------------------- | ------------------------------------------------------- |
| `test/catalog/control-contract.test.ts`                             | 已修复；后续该文件全部通过                              |
| `test/catalog/embedded-surface-entry.test.ts`                       | 已修复；后续该文件全部通过                              |
| `test/catalog/provider-lifecycle.test.ts`                           | 已修复；后续该文件全部通过                              |
| `test/catalog/runtime-dependency-closure.test.ts`                   | 已修复；后续该文件全部通过                              |
| `test/cli/artifact-derived-roots-wire.test.ts`                      | 外部进程/结果断言或轮询失败，根因未充分区分；待外部复验 |
| `test/cli/document-render-wire.test.ts`                             | 外部进程/结果断言或轮询失败，根因未充分区分；待外部复验 |
| `test/cli/external-run/gemini.test.ts`                              | 外部进程/结果断言或轮询失败，根因未充分区分；待外部复验 |
| `test/cli/external-run/index-recovery.test.ts`                      | 外部进程/结果断言或轮询失败，根因未充分区分；待外部复验 |
| `test/cli/external-run/queue.test.ts`                               | 外部进程/结果断言或轮询失败，根因未充分区分；待外部复验 |
| `test/cli/external-run/renew.test.ts`                               | 外部进程/结果断言或轮询失败，根因未充分区分；待外部复验 |
| `test/cli/readonly-main-run-boundary.test.ts`                       | 已取证 sandbox_apply 被拒；待外部复验                   |
| `test/cli/workflow-scaffold-wire.test.ts`                           | 主干已知 ENOENT，范围外保留                             |
| `test/empty-catalog.test.ts`                                        | 端口锁探测被拒；待外部复验                              |
| `test/host/artifact-control-wire.test.ts`                           | 端口锁探测被拒；待外部复验                              |
| `test/host/artifact-derived-roots-wire.test.ts`                     | 端口锁探测被拒；待外部复验                              |
| `test/host/artifact-library-path-wire.test.ts`                      | 端口锁探测被拒；待外部复验                              |
| `test/host/artifact-library/file-source-wire.test.ts`               | 端口锁探测被拒；待外部复验                              |
| `test/host/artifact-library/library-by-session.test.ts`             | 端口锁探测被拒；待外部复验                              |
| `test/host/artifact-library/library-live-topic-wire.test.ts`        | 端口锁探测被拒；待外部复验                              |
| `test/host/artifact-library/library-page-limit.test.ts`             | 端口锁探测被拒；待外部复验                              |
| `test/host/artifact-library/library-rpc.test.ts`                    | 端口锁探测被拒；待外部复验                              |
| `test/host/artifact-library/prebuilt-team-charter.test.ts`          | 端口锁探测被拒；待外部复验                              |
| `test/host/artifact-read-only-publish-wire.test.ts`                 | 端口锁探测被拒；待外部复验                              |
| `test/host/automation-control-wire.test.ts`                         | 端口锁探测被拒；待外部复验                              |
| `test/host/automation-dispatch.test.ts`                             | 端口锁探测被拒；待外部复验                              |
| `test/host/automation-manual-run-wire.test.ts`                      | 端口锁探测被拒；待外部复验                              |
| `test/host/automation-network-read-wire.test.ts`                    | 端口锁探测被拒；待外部复验                              |
| `test/host/automation-preapproval-wire.test.ts`                     | 端口锁探测被拒；待外部复验                              |
| `test/host/automation-rpc.test.ts`                                  | 端口锁探测被拒；待外部复验                              |
| `test/host/automation-subagent-dispatch-unattended.test.ts`         | 端口锁探测被拒；待外部复验                              |
| `test/host/automation-tools-wire.test.ts`                           | 端口锁探测被拒；待外部复验                              |
| `test/host/automation-unattended-approval.test.ts`                  | 端口锁探测被拒；待外部复验                              |
| `test/host/capabilities.test.ts`                                    | 端口锁探测被拒；待外部复验                              |
| `test/host/capability-wire.test.ts`                                 | 端口锁探测被拒；待外部复验                              |
| `test/host/context-usage-control-wire.test.ts`                      | 端口锁探测被拒；待外部复验                              |
| `test/host/context-window.test.ts`                                  | 端口锁探测被拒；待外部复验                              |
| `test/host/declared-internals-wire.test.ts`                         | 端口锁探测被拒；待外部复验                              |
| `test/host/deferred-capabilities-wire.test.ts`                      | 端口锁探测被拒；待外部复验                              |
| `test/host/derived-session-wire.test.ts`                            | 端口锁探测被拒；待外部复验                              |
| `test/host/document-render-wire.test.ts`                            | 端口锁探测被拒；待外部复验                              |
| `test/host/expert-package-wire.test.ts`                             | 端口锁探测被拒；待外部复验                              |
| `test/host/external-agent-control-wire.test.ts`                     | 端口锁探测被拒；待外部复验                              |
| `test/host/external-agent-event-replay-wire.test.ts`                | 端口锁探测被拒；待外部复验                              |
| `test/host/external-agent-generation-wire.test.ts`                  | 端口锁探测被拒；待外部复验                              |
| `test/host/external-agent.test.ts`                                  | 外部进程/结果断言或轮询失败，根因未充分区分；待外部复验 |
| `test/host/external-antigravity-files-wire.test.ts`                 | 外部进程/结果断言或轮询失败，根因未充分区分；待外部复验 |
| `test/host/external-file-library-wire.test.ts`                      | 外部进程/结果断言或轮询失败，根因未充分区分；待外部复验 |
| `test/host/external-gemini-files-wire.test.ts`                      | 外部进程/结果断言或轮询失败，根因未充分区分；待外部复验 |
| `test/host/external-plugin-lifecycle-wire.test.ts`                  | 端口锁探测被拒；待外部复验                              |
| `test/host/external-session-input/external-agent-queue.test.ts`     | 端口锁探测被拒；待外部复验                              |
| `test/host/external-session-input/external-conversation.test.ts`    | 含 listen EPERM；待外部复验其余断言                     |
| `test/host/external-session-input/external-file-references.test.ts` | 外部进程/结果断言或轮询失败，根因未充分区分；待外部复验 |
| `test/host/external-session-input/external-handoff-bridge.test.ts`  | 端口锁探测被拒；待外部复验                              |
| `test/host/external-session-input/external-queue-release.test.ts`   | 端口锁探测被拒；待外部复验                              |
| `test/host/external-session-input/external-recovery.test.ts`        | 外部进程/结果断言或轮询失败，根因未充分区分；待外部复验 |
| `test/host/external-session-input/external-stop-resume.test.ts`     | 含 listen EPERM；待外部复验其余断言                     |
| `test/host/external-startup-failure.test.ts`                        | 含 listen EPERM；待外部复验其余断言                     |
| `test/host/file-block-transcript-wire.test.ts`                      | 端口锁探测被拒；待外部复验                              |
| `test/host/image-library-wire.test.ts`                              | 端口锁探测被拒；待外部复验                              |
| `test/host/image-wire.test.ts`                                      | 端口锁探测被拒；待外部复验                              |
| `test/host/materialization-recovery-wire.test.ts`                   | 端口锁探测被拒；待外部复验                              |
| `test/host/mcp-control-wire.test.ts`                                | 端口锁探测被拒；待外部复验                              |
| `test/host/mcp-run-preparation-wire.test.ts`                        | 端口锁探测被拒；待外部复验                              |
| `test/host/memory-control-wire.test.ts`                             | 端口锁探测被拒；待外部复验                              |
| `test/host/memory-event-replay-wire.test.ts`                        | 端口锁探测被拒；待外部复验                              |
| `test/host/memory-model-window-wire.test.ts`                        | 端口锁探测被拒；待外部复验                              |
| `test/host/memory-work-wire.test.ts`                                | 外部进程/结果断言或轮询失败，根因未充分区分；待外部复验 |
| `test/host/plugin-control-user-scope-wire.test.ts`                  | 端口锁探测被拒；待外部复验                              |
| `test/host/plugin-peer-control-wire.test.ts`                        | 端口锁探测被拒；待外部复验                              |
| `test/host/prebuilt-expert-persona.test.ts`                         | 端口锁探测被拒；待外部复验                              |
| `test/host/presented-replay-wire.test.ts`                           | 端口锁探测被拒；待外部复验                              |
| `test/host/readonly-main-run-boundary.test.ts`                      | 端口锁探测被拒；待外部复验                              |
| `test/host/session-holder-gate-wire.test.ts`                        | 端口锁探测被拒；待外部复验                              |
| `test/host/session-input-wire.test.ts`                              | 端口锁探测被拒；待外部复验                              |
| `test/host/session-present-wire.test.ts`                            | 端口锁探测被拒；待外部复验                              |
| `test/host/session-replay-rpc.test.ts`                              | 端口锁探测被拒；待外部复验                              |
| `test/host/skill-wire.test.ts`                                      | 端口锁探测被拒；待外部复验                              |
| `test/host/subagent-dispatch-confirm-wire.test.ts`                  | 端口锁探测被拒；待外部复验                              |
| `test/host/subagent-event-replay-wire.test.ts`                      | 端口锁探测被拒；待外部复验                              |
| `test/host/summon-external-runtime-wire.test.ts`                    | 外部进程/结果断言或轮询失败，根因未充分区分；待外部复验 |
| `test/host/summon-provider-disable-wire.test.ts`                    | 外部进程/结果断言或轮询失败，根因未充分区分；待外部复验 |
| `test/host/summon-wire.test.ts`                                     | 端口锁探测被拒；待外部复验                              |
| `test/host/surface-browser-isolation-wire.test.ts`                  | 浏览器启动退出；待外部真浏览器复验                      |
| `test/host/team-event-replay-wire.test.ts`                          | 端口锁探测被拒；待外部复验                              |
| `test/host/team-member-history-wire.test.ts`                        | 端口锁探测被拒；待外部复验                              |
| `test/host/team-start-next-run.test.ts`                             | 端口锁探测被拒；待外部复验                              |
| `test/host/web-wire.test.ts`                                        | 端口锁探测被拒；待外部复验                              |
| `test/host/wiki-wire.test.ts`                                       | 端口锁探测被拒；待外部复验                              |
| `test/host/work-executors-wire.test.ts`                             | 端口锁探测被拒；待外部复验                              |
| `test/host/work-tool-absorb-wire.test.ts`                           | 端口锁探测被拒；待外部复验                              |
| `test/host/work-wire.test.ts`                                       | 端口锁探测被拒；待外部复验                              |
| `test/host/workflow-control-wire.test.ts`                           | 端口锁探测被拒；待外部复验                              |
| `test/host/workflow-expert-step-wire.test.ts`                       | 端口锁探测被拒；待外部复验                              |

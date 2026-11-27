# 第二阶段集成收尾回执

日期：2026-11-26（本机时区）。本轮是 Q5 语义合并与集成验证，没有新增视觉场景；Q5 的场景完成口径仍见 `q5-native.md`，不将本轮构建和协议测试算作真机验收。

## 当前结论

- 六处文件内容冲突已解决，Git 索引仍保留 unmerged stage，须由指挥暂存。未提交、未推送，未修改锁文件或新增 npm 依赖。
- `pnpm -r build` 已两次完整退出0；46个变更包的 typecheck、lint 均退出0。最后补充 CLI/自动化测试后，两包再次静态检查通过。
- 46包均调用过 Vitest（含验收包全包）；修复后的应用、自动化、技能、团队、邮件连接器整包通过。CLI 已排除两个明确环境受限文件复验，74文件568条通过；之后新增数据根回归，settings 文件15条通过。
- **测试尚未全绿**：验收包的5条守卫仍失败，详情见“需要指挥裁决”；另有监听、真实主目录写入、嵌套 Seatbelt、浏览器启动受沙箱限制。没有修改守卫、放宽业务断言、增加超时或把跳过计为通过。

## 冲突处置

| 冲突文件                                                | 最终保留的语义                                                                                                                               |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `control/rules/core-modules.json`                       | stage 2/3 的 vitest、bdd、smoke 条目并集；逐项核对两侧均零丢失。随后仅把共用编辑状态/钩子及测试映射更新到 shared/ui 的真实路径。             |
| `packages/topos-host/src/host-wiring.ts`                | Q1 辅助服务、用量标题访问、更新忙碌访问、存储服务、导入恢复，与 Q5 后台生命周期参与者同时接入。构造器继续传真实后台控制器。                  |
| `packages/topos-host/src/host-disposal.ts`              | 先释放原生屏障与参与者；等待已有 cleanup、启动任务、存储停止和辅助服务停止；随后释放工作区及进程上下文。插件后台服务关闭仍先于进程策略释放。 |
| `packages/topos-host/src/plugin-background-services.ts` | 同时保留 processTasks 端口、后台状态读取/prepare，以及重启准备期的启停拒绝；保留原代际、迟到关闭和进程作用域清理。                           |
| `packages/topos-host/src/index.ts`                      | 同时保留本机更新信任与 Q5 原生生命周期、资源、进程观察、注意状态和摘要导出。                                                                 |
| `packages/topos-host/vitest.config.ts`                  | 同时保留 session-history、node-api、surface-lifecycle 别名；另外补齐 node-api/node 子入口，并排在根别名前，避免前缀吞并。                    |

## 根因与修复

1. **声明构建无法命名历史投影**：`queryUsage` 返回 `usageHistory` 的推断结果，`DayUsage`/`ModelUsage` 却是未导出类型。导出原类型，不新造用量模型。Q6 仍在 S9 已过滤、去重、冻结的同一快照上投影，没有第二本账。
2. **测试解析子路径失败**：宿主测试根别名将 node-api/node 解析到 index.ts/node，207个文件因此无法加载。补公开子入口源码别名；重新跑宿主全包后业务用例得以执行，剩余环境限制与具体结果见表。
3. **编辑状态放错层**：两个功能 UI 直接引用 desktop 钩子，被原分层守卫拦截。共用编辑状态与钩子原样迁入 `src/shared/ui`，桌面生命周期只消费它；真实调用者和测试均更新，分层及生命周期组25条通过。没有视觉、交互或文案调整。
4. **CLI 有效数据根丢失**：注入 homedir 后，读取使用正确根，返回值却再次调用 resolveHome 得到 undefined，下一上下文退回真实主目录。跟踪到 init 的第二次 readCliConfig 跨根；返回 `runtime.home`，并补公开 loadSettings→重开上下文→真实写入的回归。其他旧 CLI 夹具现在也完整隔离数据根，不再借用真实 `~/.topos`。
5. **异步关闭未等待**：宿主9文件中的清理在 dispose Promise 完成前删除目录，新增维护/辅助服务在途写入导致 ENOTEMPTY。等待真实关闭 Promise，再删除目录；相关9文件41条通过，没有增加 rm 重试或 sleep。
6. **旧重启预期与 Q5 新事实冲突**：无窗口、无后台服务是确定空闲；更新测试改为验证空集合、真实参与者读取失败、草稿阻止与注销恢复。没有移除未知参与者失败保护。
7. **新增注册未纳入旧精确清单**：更新邮件、团队、自动化入口测试的完整注册集合。自动化把任务方法清单与配置/执行/诊断方法分清，合并公开入口仍包含全部方法；任务层逐方法测试不再把配置方法误交给任务控制器。配置测试和完整注册断言保留。
8. **控件适配与测试环境不足**：安全/模型下拉按当前 Ant Design 控件选择，继续断言真实保存参数及确认；自动化调度选择按 radio 操作；技能编辑用例补 jsdom 缺少的 ResizeObserver 替身，草稿取消/丢弃/读取断言不变。
9. **进程启动缺少窗口隐藏选项**：补齐固定 ps 查询及专用浏览器启动的 windowsHide；原 Windows 子进程守卫2条通过，没有更改守卫。
10. **发行声明不完整**：两个新插件缺 prompts/appActions/interceptors/backgroundServices/providedSlots/consumedSlots/internalTerms 空集合；伙伴插件缺后台依赖打包选择；CLI 发行了4个渠道适配器却缺其 owner。补真实声明与已有 owner 的发行选择，保留两侧能力；没有增加依赖安装或变更锁文件。
11. **新测试配置深读 core**：9个新增/修改配置不在既有开发别名豁免表内；移除对 core 内部源码路径的别名，依赖公开构建入口。没有修改豁免表；这9包及伙伴插件随后整包测试通过。
12. **目录摘要核对受并发构建影响**：一次目录复验与构建重叠，两个插件在摘要和复制之间被重建，触发 staging 摘要不一致。最终目录验证需在制品准备结束后串行执行，不能把并发写制品的结果判为产品故障。

13. **原生依赖整包复制**：node-pty 自带多平台预编译及构建辅助二进制，新增依赖进入 sidecar 后，最终原生门禁发现40件异平台文件。已核对安装包内加载器实际只读取 build/Release、build/Debug 或目标 prebuilds；新增脚本在真实 buildSidecar 末端对 sidecar/catalog 同时筛选目标预编译运行文件，存在目标预编译时去掉构建机备用 build，并去掉非运行所需的 deps/third_party。目标预编译缺失只接受本机同目标的 Release 构建，否则明确拒绝。最终原生门禁保持原样且通过。新增3条用例先3红后3绿；将筛选方向改反时2红1绿，逐字节还原 True，SHA-256 `ff6c7cf7548cced6dd36ddc8a0565faa84ec418c2af7d91aacf2508992749d87`，还原后3条再次通过。

## 公共接口与影响

- `usage/history.ts` 导出既有 `ModelUsage`、`DayUsage`，字段与统计口径不变。
- `resolveSettings`/`loadSettings` 的 home 现在提供实际运行时数据根；没有修改参数契约。
- 自动化内部模块新增 `AUTOMATION_TASK_METHODS`，原聚合 `AUTOMATION_METHODS` 由它与其他控制器方法组合；所有既有方法继续注册，未新增 RPC。
- 共用编辑事实与钩子迁到 shared/ui；旧 desktop 私有路径及对应旧测试被移动，指挥须一并暂存新增与删除。
- CLI 发行清单补已有渠道 owner；伙伴后台依赖选择与两个插件声明补齐。没有新增 npm 依赖。

## 验证命令与逐包结果

范围按 `git diff --name-only main...HEAD -- packages` 去重并并入工作区本轮变更，共46包。静态命令为每包 `pnpm --filter <name> run typecheck`、`pnpm --filter <name> run lint`；Vitest 首轮为每包 `pnpm --filter <name> exec vitest run --passWithNoTests`，没有用零测试冒充有测试。experts 本来无测试文件。

日志目录 `/tmp/ux6-verification/`，原始全包为 `<目录>-vitest.log`；整包复验为 `<包短名>-final-vitest.log`；配置变更复验为 `<目录>-config-final.log`。静态JSON为 `static.json`，全包JSON为 `vitest.json`，复验为 `rerun.json`/`config-tests.json`。

| 包                                  | 类型 | lint | Vitest（最后可用整包结果；特殊项明确注明）                                                                                                     |
| ----------------------------------- | ---- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `@topos/app`                        | 通过 | 通过 | 文件 69 通过 (69)；用例 300 通过 (300)                                                                                                         |
| `@topos/assistant-channel-dingtalk` | 通过 | 通过 | 文件 1 通过 (1)；用例 1 通过 (1)                                                                                                               |
| `@topos/assistant-channel-discord`  | 通过 | 通过 | 文件 1 通过 (1)；用例 1 通过 (1)                                                                                                               |
| `@topos/assistant-channel-slack`    | 通过 | 通过 | 文件 1 通过 (1)；用例 1 通过 (1)                                                                                                               |
| `@topos/assistant-channel-telegram` | 通过 | 通过 | 文件 1 通过 (1)；用例 2 通过 (2)                                                                                                               |
| `@topos/cli`                        | 通过 | 通过 | 文件 74 通过 (74)；用例 568 通过 (568)；显式排除approval与stdio两个环境文件；settings新增回归另15条通过。                                      |
| `@topos/connector-github`           | 通过 | 通过 | 文件 3 通过 (3)；用例 6 通过 (6)                                                                                                               |
| `@topos/connector-netease-mail`     | 通过 | 通过 | 文件 5 通过 (5)；用例 17 通过 (17)                                                                                                             |
| `@topos/core`                       | 通过 | 通过 | 全包初跑3570通过/35失败/17跳过；Windows守卫修复后2条通过；其他失败为真实主目录/Seatbelt受限。                                                  |
| `topos-desktop`                     | 通过 | 通过 | 初跑159通过/4失败；刷新并修复原生筛选后13文件164条通过，显式筛除2条已确认监听受限的用例。                                                      |
| `@topos/document-render`            | 通过 | 通过 | 文件 1 通过 (1)；用例 12 通过 (12)                                                                                                             |
| `@topos/experts`                    | 通过 | 通过 | 无测试文件（退出0）                                                                                                                            |
| `@topos/host`                       | 通过 | 通过 | 全包初跑：133文件611条通过，129文件676条失败；其中9文件修复后41条通过。端口与收场伴生失败见下方清单，未称整包通过。                            |
| `@topos/plugin-acceptance`          | 通过 | 通过 | 全包初跑389通过/234失败/10跳过（另含加载失败）；package守卫复验236通过/4失败；目录复验51通过/1失败，剩余为默认停用项不应强制激活的旧守卫预期。 |
| `@topos/plugin-app-theme`           | 通过 | 通过 | 文件 22 通过 (22)；用例 158 通过 (158)                                                                                                         |
| `@topos/plugin-artifact`            | 通过 | 通过 | 文件 42 通过 (42)；用例 329 通过 (329)                                                                                                         |
| `@topos/plugin-assistant-channels`  | 通过 | 通过 | 文件 22 通过 (22)；用例 74 通过 (74)                                                                                                           |
| `@topos/plugin-automation`          | 通过 | 通过 | 文件 40 通过 (40)；用例 469 通过 (469)                                                                                                         |
| `@topos/plugin-browser-operation`   | 通过 | 通过 | 文件 2 通过 (2)；用例 3 通过 (3)                                                                                                               |
| `@topos/plugin-calendar`            | 通过 | 通过 | 文件 5 通过 (5)；用例 12 通过 (12)                                                                                                             |
| `@topos/plugin-code-intelligence`   | 通过 | 通过 | 文件 2 通过 (2)；用例 2 通过 (2)                                                                                                               |
| `@topos/plugin-companions`          | 通过 | 通过 | 文件 5 通过 (5)；用例 26 通过 (26)                                                                                                             |
| `@topos/plugin-context`             | 通过 | 通过 | 文件 24 通过 (24)；用例 183 通过 (183)                                                                                                         |
| `@topos/plugin-contract`            | 通过 | 通过 | 文件 24 通过 (24)；用例 256 通过 (256)                                                                                                         |
| `@topos/plugin-development`         | 通过 | 通过 | 文件 2 通过 (2)；用例 5 通过 (5)                                                                                                               |
| `@topos/plugin-document-render`     | 通过 | 通过 | 文件 6 通过 (6)；用例 27 通过 (27)                                                                                                             |
| `@topos/plugin-document-workshop`   | 通过 | 通过 | 文件 2 通过 (2)；用例 2 通过 (2)                                                                                                               |
| `@topos/plugin-external-agent`      | 通过 | 通过 | 文件 2 失败                                                                                                                                    | 115 通过 | 1 跳过 (118)；用例 2 失败 | 598 通过 | 3 跳过 (603)；失败2文件均为消息桥监听EPERM。 |
| `@topos/plugin-goal`                | 通过 | 通过 | 文件 2 通过 (2)；用例 5 通过 (5)                                                                                                               |
| `@topos/plugin-history-import`      | 通过 | 通过 | 文件 3 通过 (3)；用例 4 通过 (4)                                                                                                               |
| `@topos/plugin-image-generation`    | 通过 | 通过 | 文件 6 通过 (6)；用例 21 通过 (21)                                                                                                             |
| `@topos/plugin-learning`            | 通过 | 通过 | 文件 2 通过 (2)；用例 2 通过 (2)                                                                                                               |
| `@topos/plugin-local-inference`     | 通过 | 通过 | 文件 2 通过 (2)；用例 3 通过 (3)                                                                                                               |
| `@topos/plugin-local-input`         | 通过 | 通过 | 文件 1 通过 (1)；用例 1 通过 (1)                                                                                                               |
| `@topos/plugin-memory`              | 通过 | 通过 | 文件 44 通过 (44)；用例 320 通过 (320)                                                                                                         |
| `@topos/plugin-node-api`            | 通过 | 通过 | 文件 16 通过 (16)；用例 76 通过 (76)                                                                                                           |
| `@topos/plugin-runtime`             | 通过 | 通过 | 文件 56 通过 (56)；用例 455 通过 (455)                                                                                                         |
| `@topos/plugin-side-inquiry`        | 通过 | 通过 | 文件 2 通过 (2)；用例 2 通过 (2)                                                                                                               |
| `@topos/plugin-skill`               | 通过 | 通过 | 文件 52 通过 (52)；用例 344 通过 (344)                                                                                                         |
| `@topos/plugin-ssh`                 | 通过 | 通过 | 文件 2 通过 (2)；用例 2 通过 (2)                                                                                                               |
| `@topos/plugin-team`                | 通过 | 通过 | 文件 72 通过 (72)；用例 675 通过 (675)                                                                                                         |
| `@topos/plugin-terminal`            | 通过 | 通过 | 文件 2 通过 (2)；用例 4 通过 (4)                                                                                                               |
| `@topos/plugin-ui-api`              | 通过 | 通过 | 文件 7 通过 (7)；用例 24 通过 (24)                                                                                                             |
| `@topos/plugin-voice-input`         | 通过 | 通过 | 文件 5 通过 (5)；用例 6 通过 (6)                                                                                                               |
| `@topos/plugin-wiki`                | 通过 | 通过 | 文件 6 通过 (6)；用例 22 通过 (22)                                                                                                             |
| `@topos/ui`                         | 通过 | 通过 | 文件 4 通过 (4)；用例 11 通过 (11)                                                                                                             |

其他定向命令与结果：

- `pnpm --filter @topos/host exec vitest run test/lock-ownership.test.ts test/read-image-modalities.test.ts test/session-model.test.ts test/session-not-stranded.test.ts test/session-summon.test.ts test/session-takeover.test.ts test/stale-session-lock.test.ts test/thinking-snapshot.test.ts test/update-preparation.test.ts`：9文件41条通过。
- `pnpm --filter @topos/app exec vitest run test/package/module-boundaries.test.ts test/features/models/ui/model-exchange-dialog.test.tsx test/shared/ui/window-draft.test.tsx test/platform/desktop/window-lifecycle.test.ts test/platform/desktop/use-window-lifecycle.test.tsx`：5文件25条通过；随后整包300条通过。
- `pnpm --filter @topos/core exec vitest run test/package/windows-hide.test.ts`：2条通过。
- `pnpm --filter @topos/cli exec vitest run test/commands/init.test.ts test/commands/run-plugin-commands.test.ts test/cli.test.ts`：21条通过；run/run-repl另43条通过；再做74文件568条复验。
- `pnpm --filter @topos/plugin-automation exec vitest run test/node/control.test.ts test/node/configuration-control.test.ts test/plugin-entry.test.ts test/surface/ui/automation-editor-dialog.test.tsx`：41条通过，之后整包469条通过。
- 设置数据根变异：把 runtime.home 改回 resolveHome，新增用例1失败；逐字节还原 True，SHA-256 `b460071c867fe99af6176b16e3e7112b4017eaf6719e8014871276ceb7bf8480`。还原后 settings 文件15条通过。日志 `/tmp/ux6-mutation-red.log`、`/tmp/ux6-settings-final.log`。

## 需要指挥裁决：保留失败的5条守卫

原命令 `pnpm --filter @topos/plugin-acceptance exec vitest run test/package`，48文件中44通过/4失败，240条中236通过/4失败；日志 `/tmp/ux6-guards-final.log`。

1. `test/package/tool-descriptor-coverage.test.ts`：所有工具描述的缺项仍为空，但总工具数被精确写死为53；新增两个完整声明工具后实际55。不删除功能、不改守卫即可保留这个失败，需要守卫owner核对增量后决定更新精确基线。
2. `test/package/platform-neutral-vocabulary.test.ts`：新插件显示词/内部词与现有通用内容碰撞，包含“本地推理”“生成模型”“交互终端”、布局变量 slack 和原生协议举例。不能靠同义改写绕过领域判据；需owner明确通用机制的词表范围或重新裁定命名。
3. `test/package/platform-plugin-ownership.test.ts`：新插件的 history.cancel/commit/preview/scan/status 与平台已有RPC同名；另有局部变量 library/slack 命中 owner 标识。需决定插件契约命名或有理由的通用词归属，不能默默放行。
4. `test/package/plugin-no-platform-layout.test.ts`：渠道适配器的远端 REST 路径 `users/@me` 被识别为存储布局。它用于远端 API，不读写平台磁盘；仍未拆字符串规避扫描，也未给守卫加例外。需owner审查规则适用性。

5. `test/catalog/full-activation.test.ts`：串行稳定制品复验后，仅“所有目录项必须 active”失败；4个新渠道适配器按真实 manifest 的 `defaultEnabled:false` 正确保持 disabled，激活 outcomes 和 diagnostics 断言已通过。不能为让旧守卫变绿而默认启用这些可选连接。需要指挥确认守卫应如何表达默认停用项，未修改测试断言。最终目录3文件中2通过/1失败，52条中51通过/1失败；运行依赖闭包47条与发行目录2条全部通过，日志 `/tmp/ux6-catalog-stable.log`。

## 真实环境复验

以下是首次完整执行中确认受环境限制的文件；列出文件名便于真实环境逐包复验。`tempHome` 将 EPERM 当作端口不可用，报“连续12个根占用”，单次Node/tsx探针已确认权限原因，不应继续靠随机根重试。

### `topos-core`

```text
test/composition/main-run-writable-roots.test.ts
test/composition/tool-context-wiring.test.ts
test/exec/child-inheritance.test.ts
test/exec/extra-writable-roots.test.ts
test/exec/node-probe.test.ts
test/exec/seatbelt-kernel.test.ts
test/tools/boundary-follows-mode.test.ts
```

### `topos-cli`

```text
test/commands/approval.test.ts
test/transport/stdio.test.ts
```

### `topos-host`

```text
test/agent-shell-wire.test.ts
test/approval-incremental.test.ts
test/approval-publication.test.ts
test/approval-tool-grant-wire.test.ts
test/archived-tasks-rpc.test.ts
test/asset-remove-rpc.test.ts
test/assets-locks.test.ts
test/attach-pending-authority.test.ts
test/attach-resilience.test.ts
test/background-rpc.test.ts
test/background-wire.test.ts
test/bootstrap-credential.test.ts
test/bootstrap-wire.test.ts
test/capability-state.test.ts
test/catalog-invalidation-wire.test.ts
test/client-slot-release.test.ts
test/control-desktop-rpc.test.ts
test/control-rpc.test.ts
test/daemon-endpoint.test.ts
test/daemon-lifecycle.test.ts
test/daemon-outlives-shell.test.ts
test/daemon-stdin-reaping.test.ts
test/daemon-stdin-shutdown.test.ts
test/deferred-capability-wiring.test.ts
test/deferred-plugin-providers.test.ts
test/derived-sessions.test.ts
test/desktop-settings.test.ts
test/desktop-status-e2e.test.ts
test/gates.test.ts
test/handover-no-duplicate-seq.test.ts
test/history-replay.test.ts
test/home-plugin-wire.test.ts
test/host-approval-policy.test.ts
test/host-command-pattern.test.ts
test/host-persona-prompt.test.ts
test/host-process-policy-wire.test.ts
test/html-preview.test.ts
test/kernel-track-removed-wire.test.ts
test/late-frame-run.test.ts
test/launcher-identity-wire.test.ts
test/listen-control.test.ts
test/listen-ticket.test.ts
test/live-user-turn.test.ts
test/local-model-provider.test.ts
test/local-page-gate.test.ts
test/media-preview.test.ts
test/message-segment-frames.test.ts
test/model-channel-rpc.test.ts
test/model.test.ts
test/observability-rpc.test.ts
test/plugin-agent-access.test.ts
test/plugin-call-drain.test.ts
test/plugin-call-request-abort.test.ts
test/plugin-call-rpc.test.ts
test/plugin-call-scope-close-rpc.test.ts
test/plugin-call-scope-rpc.test.ts
test/plugin-catalog-rpc.test.ts
test/plugin-catalog-trust.test.ts
test/plugin-command-rpc.test.ts
test/plugin-diagnostics-access.test.ts
test/plugin-enablement-rpc.test.ts
test/plugin-lifecycle-interrupt-wire.test.ts
test/plugin-model-rpc.test.ts
test/plugin-platform-native-access.test.ts
test/plugin-prompt-dirs.test.ts
test/plugin-readiness.test.ts
test/plugin-run-preparation.test.ts
test/plugin-session-access.test.ts
test/plugin-session-control.test.ts
test/plugin-session-held-queue.test.ts
test/plugin-session-policy.test.ts
test/plugin-session-presentation.test.ts
test/plugin-shared-catalog-rpc.test.ts
test/plugin-surface-headers.test.ts
test/plugin-surface-renewal.test.ts
test/plugin-surface-rpc.test.ts
test/plugin-topic-session.test.ts
test/plugin-user-runtime.test.ts
test/process-grant-rpc.test.ts
test/queue-control.test.ts
test/queue-visibility.test.ts
test/queued-drain.test.ts
test/queued-race.test.ts
test/queued-resume.test.ts
test/rate-limit-e2e.test.ts
test/request-answer.test.ts
test/restart-restore.test.ts
test/run-cleanup-wire.test.ts
test/run-failure.test.ts
test/sandbox-audit-driver.test.ts
test/sandbox-full-access.test.ts
test/second-run-frames.test.ts
test/security-audit-boundaries.test.ts
test/security-export.test.ts
test/security-governance.test.ts
test/security-rpc.test.ts
test/session-announce.test.ts
test/session-empty.test.ts
test/session-history.test.ts
test/session-input-claim.test.ts
test/session-protocol-directory.test.ts
test/session.test.ts
test/single-executor.test.ts
test/single-instance-race.test.ts
test/single-instance-wire.test.ts
test/single-instance.test.ts
test/socket-reset.test.ts
test/stale-temp.test.ts
test/startup-phases-wire.test.ts
test/submit-annotations.test.ts
test/summon-release.test.ts
test/summon-rpc.test.ts
test/upload-stream-control.test.ts
test/user-name-wire.test.ts
test/user-shell-path-wire.test.ts
test/user-turn-broadcast.test.ts
test/wire-escape-hatch.test.ts
test/workspace-browser-locate.test.ts
test/workspace-files.test.ts
```

### `topos-plugin-external-agent`

```text
test/node/message-bridge.test.ts
```

### `topos-plugin-acceptance`

```text
test/cli/artifact-derived-roots-wire.test.ts
test/cli/external-run/gemini.test.ts
test/cli/external-run/index-recovery.test.ts
test/cli/external-run/queue.test.ts
test/cli/external-run/renew.test.ts
test/host/artifact-derived-roots-wire.test.ts
test/host/artifact-library-path-wire.test.ts
test/host/artifact-library/library-live-topic-wire.test.ts
test/host/artifact-read-only-publish-wire.test.ts
test/host/automation-control-wire.test.ts
test/host/automation-dispatch.test.ts
test/host/automation-network-read-wire.test.ts
test/host/automation-preapproval-wire.test.ts
test/host/automation-rpc.test.ts
test/host/automation-subagent-dispatch-unattended.test.ts
test/host/automation-tools-wire.test.ts
test/host/automation-unattended-approval.test.ts
test/host/capability-wire.test.ts
test/host/context-usage-control-wire.test.ts
test/host/context-window.test.ts
test/host/declared-internals-wire.test.ts
test/host/derived-session-wire.test.ts
test/host/document-render-wire.test.ts
test/host/external-agent-control-wire.test.ts
test/host/external-agent-event-replay-wire.test.ts
test/host/external-agent-generation-wire.test.ts
test/host/file-block-transcript-wire.test.ts
test/host/image-library-wire.test.ts
test/host/image-wire.test.ts
test/host/materialization-recovery-wire.test.ts
test/host/mcp-control-wire.test.ts
test/host/mcp-run-preparation-wire.test.ts
test/host/memory-control-wire.test.ts
test/host/memory-event-replay-wire.test.ts
test/host/memory-model-window-wire.test.ts
test/host/memory-work-wire.test.ts
test/host/plugin-control-user-scope-wire.test.ts
test/host/plugin-peer-control-wire.test.ts
test/host/presented-replay-wire.test.ts
test/host/readonly-main-run-boundary.test.ts
test/host/session-holder-gate-wire.test.ts
test/host/session-input-wire.test.ts
test/host/session-present-wire.test.ts
test/host/session-replay-rpc.test.ts
test/host/skill-wire.test.ts
test/host/subagent-event-replay-wire.test.ts
test/host/summon-wire.test.ts
test/host/surface-browser-isolation-wire.test.ts
test/host/team-event-replay-wire.test.ts
test/host/team-member-history-wire.test.ts
test/host/web-wire.test.ts
test/host/wiki-wire.test.ts
test/host/work-executors-wire.test.ts
test/host/work-tool-absorb-wire.test.ts
test/host/work-wire.test.ts
test/host/workflow-control-wire.test.ts
test/host/workflow-expert-step-wire.test.ts
```

### `topos-desktop`

```text
test/dev-frontend.test.ts
test/sidecar-bundle.test.ts
```

限制说明：core 的主目录夹具要求真实 home 可写，Seatbelt 用例要求可调用 sandbox-exec；外部运行与 CLI stdio 使用 tsx CLI，其 IPC socket 被沙箱拒绝，直接探针日志 `/tmp/ux6-tsx-probe.log`。验收包浏览器隔离测试还需要原生浏览器进程权限。以上不通过不代表相应业务断言已执行。

验收全包首轮还有多个文件被两个非法 manifest 的共享加载前置挡住；包级契约守卫复验已能解析并执行，具体全包结果仍需在完成上面5项裁决且允许监听的环境重跑，不能用局部绿覆盖首轮全包失败。

原生复验：本轮没有 cargo 或真机验收。继续覆盖 Q5 的退出/隐藏/草稿/IME/重连/多窗口与 Windows 首帧、减少透明/动态、菜单栏/托盘；Rust 编译遵循本机可用 SDK 环境约定。

## 最终检查补充

- `pnpm -r build`：两次完整退出0，日志 `/tmp/ux6-build.log`、`/tmp/ux6-build-final.log`；第三次由 prepare-bundle 内部触发的运行时和前端构建也通过，最初铺包在原生门禁处失败，随后修复筛选并单独运行 `node packages/topos-desktop/scripts/build-sidecar.mjs` 退出0，没有重复安装依赖。
- 实际 sidecar 与插件目录的最终原生二进制门禁通过；`file -b` 的 Node、两根目录中的 `node-pty/prebuilds/darwin-arm64/pty.node` 均为 Mach-O arm64。日志 `/tmp/ux6-sidecar-final.log`。没有创建或交付 dmg/安装包。
- `SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk pnpm --filter topos-desktop exec vitest run -t '^(?!.*(?:铺出来的那份后台服务真的起得来|本机端口有人听才算可复用))'`：13文件164通过/2跳过；其中真实隔离目录加载、全部46个发行插件入口解析和原生进程监督器运行成功。这里只过滤两条已确认监听受限的用例，未修改永久测试选择。桌面 typecheck/lint 随后再次通过。
- 46包静态检查全通过；CLI/自动化最后补充后再次 typecheck/lint 通过；10个配置/声明修订包整包复验均退出0。
- 临时诊断埋点全部逐字节恢复，不遗留 console.error；`git diff --check` 通过。六个冲突文件仍需指挥 git add；同时暂存共享UI迁移的新文件与旧文件删除。
- Sumi 最后检查 `PASS check#r20261127050027310-59a8d8 tier=delta`；5条 protected-paths 均为信息级，未放宽守卫。
- 全量测试未转绿：明确保留上面5项守卫阻断和真实环境复验清单。

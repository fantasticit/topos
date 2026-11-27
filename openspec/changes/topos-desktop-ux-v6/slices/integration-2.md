# 第二阶段集成收尾回执

日期：2026-11-26（本机时区）。本轮是 Q5 语义合并与集成验证，没有新增视觉场景；Q5 的场景完成口径仍见 `q5-native.md`，不将本轮构建和协议测试算作真机验收。

## 当前结论

- 上一轮冲突解决和集成修复已由指挥以 `5793d9b1f` 提交。本轮按五项裁决续修，仅修改文件，没有 add、commit、push，没有改锁文件或新增依赖。
- `pnpm -r build` 已两次完整退出0；46个变更包的 typecheck、lint 均退出0。最后补充 CLI/自动化测试后，两包再次静态检查通过。
- 46包均调用过 Vitest（含验收包全包）；修复后的应用、自动化、技能、团队、邮件连接器整包通过。CLI 已排除两个明确环境受限文件复验，74文件568条通过；之后新增数据根回归，settings 文件15条通过。
- 原五项守卫已按指挥裁决处置，过程、逐项理由和本轮验证见第112行起的“指挥裁决落实”；全包仍须区分守卫结果与环境受限结果，不把跳过或加载失败计为通过。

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

范围按 `git diff --name-only main...HEAD -- packages` 去重并并入工作区本轮变更，共46包。静态命令为每包 `pnpm --filter <name> run typecheck`、`pnpm --filter <name> run lint`；Vitest 首轮为每包 `pnpm --filter <name> exec vitest run --passWithNo用例`，没有用零测试冒充有测试。experts 本来无测试文件。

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

## 指挥裁决落实：五项守卫（5793d9b1f 之后）

本节覆盖上一轮的“五项待裁决”状态。实施依据为用户本轮逐条裁决；没有修改扫描判据、关闭断言、拆分路径字符串、放宽超时或更改默认启用策略。

### 1. 工具盘点基线

精确总数53更新为55。与 main 的 manifest 工具集合逐项比较，新增的是 `@topos/plugin-goal` 的 `goal_status` 与 `@topos/plugin-image-generation` 的 `image_edit`，已在原测试旁注明。完整描述缺项集合仍必须等于空对象；既有零欠账断言保留，没有删除工具或放宽为范围判断。

### 2. 词汇命中逐条处置

| 原命中文件/字段                                                   | 判定与处置理由                                                                                                                                                                                                                                       |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `topos-core/README.md` 的“本地推理服务”                           | 讲通用兼容端点可位于本机或云端；未装该插件也成立，保留平台说明。过宽 owner 标签改为“本机模型服务管理”，明确仅指该插件管理本机模型服务的能力。                                                                                                        |
| `topos-core/src/model/index.ts` 的同一说明                        | 与 README 同一通用协议接入原理；保留，不把模型接入机制搬进插件。对应 owner 标签按上一条收窄。                                                                                                                                                        |
| `topos-core/test/composition/model-channels.test.ts` 的“本地推理” | 用户可设置的来源显示名夹具，不触发本机服务管理；保留这份来源身份数据。通过收窄插件显示词消除错误归属。                                                                                                                                               |
| `topos-host/test/model-channel-rpc.test.ts` 的同名来源夹具        | 验证来源档案往返，不依赖具体插件；保留测试语义，处理方式同上一条。                                                                                                                                                                                   |
| `topos-host/src/plugin-control-completion.ts` 的“生成模型”        | 这是任何插件都可消费的通用文本完成端口，不含文档或技能业务；保留通用错误说明。`plugin-document-workshop` 的模型槽收窄为“文档正文生成模型”；进一步扫描发现 `plugin-learning` 同样声明过宽词，收窄为“技能学习生成模型”。两者 key、权限、模型要求不变。 |
| `topos-cli/README.md` 两处“交互终端”                              | 指标准输入是否是 TTY，CLI 未安装终端插件时仍需这个判据；保留。终端插件的过宽显示词收窄为“工作区命令终端”，明确其工作区内 PTY 能力。                                                                                                                  |
| `topos-cli/src/commands/args.ts` 的同一用语                       | 通用命令行输入端判定，保留；由上述 owner 标签收窄解决碰撞。                                                                                                                                                                                          |
| `topos-cli/src/commands/dispatch.ts` 的同一用语                   | 通用 CLI 用法说明，保留；未把持续会话能力错误归给终端插件。                                                                                                                                                                                          |
| `topos-cli/test/cli.test.ts` 的同一用语                           | 测没有 TTY 的退出与提示行为，保留真实输入端语义；未修改业务断言。                                                                                                                                                                                    |
| `topos-app/.../model/transcript/scroll-pin.ts` 的 slack           | 纯滚动容差变量，无消息渠道语义；改名为 tolerance，常量改为 PIN_TOLERANCE_PX，数值与计算不变。                                                                                                                                                        |
| `topos-app/.../ui/transcript/ImageFileGrid.tsx` 的 slack          | 纯剩余滚动宽度变量；改为 remainingWidth，边缘容差常量改为 EDGE_TOLERANCE_PX，计算和交互不变。                                                                                                                                                        |
| `topos-desktop/src-tauri/src/lib.rs` 的第三方协议举例             | 协议白名单机制不需要知道某个第三方服务，删除具体服务协议示例，只保留已注册协议可能启动应用的通用说明。协议白名单代码不变。                                                                                                                           |

`Slack` 品牌及其 `internalTerms: ['slack']` 确属插件专属，继续保留在 owner manifest；未删除真实专属词。上述四个精确显示标签是 owner 范围收窄，不是将插件领域词换成近义词藏进平台。没有布局、主题或执行行为改动，标签的实际产品显示仍由既有 manifest 注入链承载，未宣称真机视觉验收。

### 3. 控制方法与局部变量

历史导入的六个控制方法统一变为 `history-import.sources/scan/preview/commit/status/cancel`；manifest、`HISTORY_METHODS`、全部分派比较及现有调用测试同步修改。插件实际模块入口仍按同一方法清单注册；全仓核对该插件没有旧 `history.*` 字面量调用。平台已有 task.history.* 与 storage.history.* 保持原义，不提供重名旧别名。没有改变存储键、作用域或导入数据格式。

原 test 先改用新命名，旧实现1条失败；更新实现后3文件4条通过，仍覆盖预览、跨主体拒绝、发布能力缺席、取消和失效预览。`topos-plugin-node-api/src/node/process-birth.ts` 的 library 只是已加载动态库句柄，改名 nativeModule，加载路径、函数签名、PID 校验和出生时间读取不变。

### 4. 远端 API 路径豁免

使用既有 `test/package/support/layout-debt.ts::LAYOUT_DEBT`，登记唯一文件 `packages/topos-assistant-channel-discord/src/adapter.ts`。理由明确写明：`users/@me` 是远端 REST API 当前账号路径，仅交远端请求客户端；不读写平台磁盘，不表达本机用户目录布局。此次新增误命中登记是用户明确授权，不增加实际存储布局欠账。

源路径保持完整，未拆字符串或改扫描正则。原守卫的“存量登记每一条都写了理由，且文件仍然命中”继续执行，确保该豁免不会静默失效。定向6条布局用例通过。

### 5. 默认配置与显式全启用

完整目录测试先按默认配置启动，保存真实 manifest 标为 defaultEnabled:false 的条目状态，新增断言要求非空且全部 disabled。然后在测试准备中以目录真实身份集合调用 `setEnabledPluginIds` 显式启用全部项；原 diagnostics、outcomes、catalog 全 active 断言完全保留。没有修改任何默认启用字段，也没有只过滤失败条目。

### 本轮验证

- 修复前四个包级守卫：4失败/28通过；历史导入命名先改测试：1失败。四个包级守卫和完整目录激活现在合计5文件36条通过，日志 `/tmp/ux6-verdict-five-green.log`。
- 完整激活首次触发4个底层错误，逐条展开均为测试根别名吞掉 `@topos/plugin-assistant-channels/transport` 子入口。真实 Node 的同目录激活探针退出0；在验收包 Vitest 配置中把公开 transport 子入口放到根别名前后，原36条全部通过。没有修改运行时装配或放宽激活断言，临时诊断埋点已恢复。
- 两次区分性变异：让默认启动强制全启用，新增默认停用用例1失败/3通过；省略显式全启用，原全 active 用例1失败/3通过。每次逐字节还原，最终SHA-256 `e7a36ed55ae7bf079c7a5650fa5b6c9376a19d655242be3b1a15db0b043f7865`；还原后的完整文件由最后一次全包执行验证。日志 `/tmp/ux6-verdict-mutation-default.log`、`/tmp/ux6-verdict-mutation-explicit.log`。
- 构建 `@topos/plugin-history-import`、`@topos/plugin-node-api` 更新真实被装配模块，两包 build 均退出0。构建结束后才运行验收包全包，未与插件源码构建并发。
- 第一轮全包196文件：103通过/93失败；802条中506通过/290失败/6跳过，另1个未处理错误。该轮在 transport 别名补齐前执行，不能把此轮失败全部归为环境。最后一轮全包196文件中104通过/92失败；802条中511通过/289失败/2跳过，另1个未处理错误。五个本次目标文件全部通过（合计36条）；其余失败按下方额外旧用例和既有环境限制分别记录，未宣称全包转绿。
- 本轮命令和完整日志：`/tmp/ux6-verdict-acceptance-final.log`、`/tmp/ux6-verdict-status.log`、`/tmp/ux6-verdict-verification/`；没有改锁文件，没有 add。

| 受影响包                         | typecheck | lint | 本轮整包 Vitest                                                                         |
| -------------------------------- | --------- | ---- | --------------------------------------------------------------------------------------- |
| `topos-app`                      | 通过      | 通过 | 文件 69 通过 (69)；用例 300 通过 (300)                                                  |
| `topos-desktop`                  | 通过      | 通过 | 文件 2 失败                                                                             | 11 通过 (13)；用例 2 失败 | 164 通过 (166)；两条失败为监听 EPERM，未跳过。 |
| `topos-plugin-acceptance`        | 通过      | 通过 | 196文件104通过/92失败；511条通过/289失败/2跳过，另1个未处理错误。本次五项36条全部通过。 |
| `topos-plugin-document-workshop` | 通过      | 通过 | 文件 2 通过 (2)；用例 2 通过 (2)                                                        |
| `topos-plugin-history-import`    | 通过      | 通过 | 文件 3 通过 (3)；用例 4 通过 (4)                                                        |
| `topos-plugin-learning`          | 通过      | 通过 | 文件 2 通过 (2)；用例 2 通过 (2)                                                        |
| `topos-plugin-local-inference`   | 通过      | 通过 | 文件 2 通过 (2)；用例 3 通过 (3)                                                        |
| `topos-plugin-node-api`          | 通过      | 通过 | 文件 16 通过 (16)；用例 76 通过 (76)                                                    |
| `topos-plugin-terminal`          | 通过      | 通过 | 文件 2 通过 (2)；用例 4 通过 (4)                                                        |

最终命令回执：

- `pnpm --filter @topos/plugin-acceptance exec vitest run`：退出1，完整结果为上述104通过/92失败；本次五个目标文件在同一全包进程均通过。完整日志 `/tmp/ux6-verdict-acceptance-final.log`，不是用定向绿替代完整执行。
- 9个受影响包均执行 typecheck/lint 且退出0；验收配置补公开子入口后该包再次 typecheck/lint 退出0。其余8包均整包跑 Vitest；7包通过，桌面包164通过/2失败，失败为两个已知监听EPERM用例。
- `sumi run check`：`PASS check#r20261127051730829-d125ae tier=delta`，无阻断项，5条 protected-paths 仅信息提示。
- `git diff --check` 与本轮格式检查通过；manifest 默认启用字段与 HEAD 逐项一致，暂存文件数0。临时埋点及两次变异均已恢复。
- 本轮没有全仓构建/全仓测试、安装依赖、修改锁文件、add、commit 或 push。两包构建与本次受影响包验证范围如上。

除本次五项裁决外，全包额外发现的非环境或待定位失败单列如下，未擅自更新其他守卫基线：

- `test/catalog/control-contract.test.ts`：同样把 desktop 目录中的默认停用条目全部当成应 active 的条目。需要后续明确它的测试启用准备；本轮只改已裁决的 full-activation 文件。
- `test/catalog/provider-lifecycle.test.ts`：provider 集合精确基线仍为9，真实发行增量后为13；还保留默认配置下必须取得全部 provider active identity 的前提。本次授权的精确基线更新仅为工具数53→55，未自行改这个额外基线。
- `test/cli/workflow-scaffold-wire.test.ts`：静态审计仍读取已经删除的 `topos-cli/test/commands/scaffold.test.ts`，抛 ENOENT；没有删除审计或放宽检查。
- `test/cli/automation-command-wire.test.ts` 的退出码2、`test/cli/document-render-wire.test.ts` 的工具缺席断言，在首轮全包中失败，尚未确认为环境原因；需另行定位，不能归到 EPERM 清单后宣称全绿。
- 其余跨进程/外部运行断言常伴随 tsx IPC、监听或 Seatbelt 受限，沿用后续真实环境复验；完整原始堆栈保存在全包日志中。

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

验收全包首轮还有多个文件被两个非法 manifest 的共享加载前置挡住；包级契约守卫复验已能解析并执行，具体全包结果仍需在落实上面五项裁决后，仍须在允许监听的环境重跑，不能用局部绿覆盖首轮全包失败。

原生复验：本轮没有 cargo 或真机验收。继续覆盖 Q5 的退出/隐藏/草稿/IME/重连/多窗口与 Windows 首帧、减少透明/动态、菜单栏/托盘；Rust 编译遵循本机可用 SDK 环境约定。

## 最终检查补充

- `pnpm -r build`：两次完整退出0，日志 `/tmp/ux6-build.log`、`/tmp/ux6-build-final.log`；第三次由 prepare-bundle 内部触发的运行时和前端构建也通过，最初铺包在原生门禁处失败，随后修复筛选并单独运行 `node packages/topos-desktop/scripts/build-sidecar.mjs` 退出0，没有重复安装依赖。
- 实际 sidecar 与插件目录的最终原生二进制门禁通过；`file -b` 的 Node、两根目录中的 `node-pty/prebuilds/darwin-arm64/pty.node` 均为 Mach-O arm64。日志 `/tmp/ux6-sidecar-final.log`。没有创建或交付 dmg/安装包。
- `SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk pnpm --filter topos-desktop exec vitest run -t '^(?!.*(?:铺出来的那份后台服务真的起得来|本机端口有人听才算可复用))'`：13文件164通过/2跳过；其中真实隔离目录加载、全部46个发行插件入口解析和原生进程监督器运行成功。这里只过滤两条已确认监听受限的用例，未修改永久测试选择。桌面 typecheck/lint 随后再次通过。
- 46包静态检查全通过；CLI/自动化最后补充后再次 typecheck/lint 通过；10个配置/声明修订包整包复验均退出0。
- 临时诊断埋点全部逐字节恢复，不遗留 console.error；`git diff --check` 通过。六个冲突文件仍需指挥 git add；同时暂存共享UI迁移的新文件与旧文件删除。
- Sumi 最后检查 `PASS check#r20261127050027310-59a8d8 tier=delta`；5条 protected-paths 均为信息级，未放宽守卫。
- 上一轮全量测试未转绿的5项守卫现已按用户裁决处置；本轮最终结果见“指挥裁决落实”，真实环境复验清单继续保留。

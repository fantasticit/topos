# 第二阶段集成收尾回执

日期：2026-11-26（本机时区）。本轮是 Q5 语义合并与集成验证，没有新增视觉场景；Q5 的场景完成口径仍见 `q5-native.md`，不将本轮构建和协议测试算作真机验收。

## 当前结论

- 冲突解决已由指挥以 `5793d9b1f` 提交，五项守卫裁决修复已由指挥以 `2eea01910` 提交。本次“集成收尾 4 / 5”继续处理真实环境剩余失败，结论见文末；仅修改文件，没有 add、commit、push，没有改锁文件或新增依赖。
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

## 真实环境剩余失败（集成收尾 4）

本节对应指挥在真实环境的 196 文件 / 191 通过 / 5 失败、7 条失败结果。原日志只读，仓库根 `.acc-full.log` 副本已删除。本轮未重跑全仓或验收全包；以下新证据只覆盖定向范围，不能据此声称全量转绿。没有新增视觉场景，也未改变默认启用策略或用户界面。

### 1. control 契约：默认停用前提与非法后台服务声明

- `control-contract.test.ts` 原先用默认配置启动 desktop 目录，却要求所有目录项激活；新增渠道等默认停用项因此正确保持 disabled、错误触发全激活断言。现在先取真实目录中 `defaultEnabled: false` 的完整集合，断言非空且全部 disabled，再按该目录全部插件身份显式启用。原来的全部 active、注册集合精确相等、平台契约形状断言均保留，没有过滤失败项。
- 调查中另发现真实加载失败：`@topos/plugin-goal` 声明 `backgroundServices: ["goal-controller"]`，但贡献声明契约按对象的 `id` 建索引，因此真实注册被拒为“未声明的贡献”。修正插件 manifest 为 `[{ "id": "goal-controller" }]`；没有修改运行时注册门或守卫。修前定向日志 `/tmp/ux6-i4-before.log`，修后同一发行目录契约用例通过。

### 2. provider 生命周期：精确基线与启用身份

对照 `git show main:<各插件 package.json>`，以下四个包在 main 均不存在；当前每份 manifest 都消费 `@topos/plugin-assistant-channels.connectors`，并声明对其 owner 的必需依赖。与 `q4-voice-browser.md` 的 G43 回执一致，均是本次 v6 合入的合法新增：

| 新增 provider（插件包）             | 扩展点 owner（所属插件）           | main 对照            |
| ----------------------------------- | ---------------------------------- | -------------------- |
| `@topos/assistant-channel-dingtalk` | `@topos/plugin-assistant-channels` | 包及 manifest 不存在 |
| `@topos/assistant-channel-telegram` | `@topos/plugin-assistant-channels` | 包及 manifest 不存在 |
| `@topos/assistant-channel-discord`  | `@topos/plugin-assistant-channels` | 包及 manifest 不存在 |
| `@topos/assistant-channel-slack`    | `@topos/plugin-assistant-channels` | 包及 manifest 不存在 |

- provider 精确数及必需关系精确数均由 9 更新为 13，并在断言旁注明四项新增。可选关系判据保持原样。
- 先以默认配置启动并断言所有默认停用目录项仍 disabled，再撤销这一启动；随后以真实运行目录身份集合显式全启用并重新启动。原因是 `host.outcomes` 是启动时快照，动态启用不会把后激活插件补入这份快照；重新启动保留了原“每个 provider 都有 active outcome”的精确断言。
- 加载失败注入场景同样按真实身份集合显式全启用，确保每个 provider 真正进入被注入的加载路径。逐项 disable/re-enable、旧 generation lease 失效、无关 provider 不受影响等断言全部保留，4 条通过。

### 3. CLI 命令：测试目录丢失真实授权

- 临时诊断实际读取运行目录状态：`@topos/plugin-automation` 为 unavailable，代码 `PLUGIN_NATIVE_CAPABILITY_UNAVAILABLE`，原因“部署来源未允许原生能力：process”。原夹具手写 `nativeCapabilities: []`，已与新增脚本执行所需的真实 manifest 不符；命令没有激活，最终被 CLI 当未知命令返回 2，尚未走到插件参数解析。
- 改为直接读取 `distribution/topos-plugin-bundles.json` 的真实 cli profile，随发行目录一起暂存与装配，继承生产配置中的进程能力与细分授权策略，避免另抄授权事实。命令列表仍断言退出 0、单份输出、无错误；无参数 show 仍断言退出 2 和单份错误。两条通过，未改断言或命令实现。临时诊断输出已还原，证据日志 `/tmp/ux6-i4-cli-catalog.log`。

### 4. 外部输入排队：提交临界区持有整轮执行

- `submitSessionOperation` 在 `serializeSessionOperation` 中等待 `submitHostInput → dispatchInput → driver` 全部结束。第一轮 driver 挂起时，第二次提交拿不到同一会话的准备锁；原用例必须等第二次提交排队返回后才调用 `model.finish`，造成稳定互等，故 30 秒超时。根因发生在外部进程启动之前。
- 新增内部 `serializeSessionPreparation`：准备阶段仍用原串行闸；`dispatchInput` 完成模型/偏好准备、运行预算与派发位预留、开始调用 driver 后，通过 `prepared` 回调释放准备闸。提交自身继续等待原运行 Promise。准备失败、直接排队或插件认领等未进入 driver 的路径由 completion 自动释放；开始运行后的异常仍回传原提交。
- 历史编辑仍使用原 `serializeSessionOperation`；运行期的 phase、dispatchingId 与队列由原历史空闲检查拒绝，不放松历史冲突保护。没有插件知识进入平台，也没有改队列规则、断言或超时。
- 新增真实 Host 回归：第一轮运行时第二条提交及时返回并排队，第一轮结束后第二轮按序执行、队列清空、相位回到 idle；另测准备闸释放与原提交仍等待结果、准备前后异常不阻断后继。新用例通过。原整轮持锁的 Red 证据：`/tmp/ux6-i4-gate-red.log`。
- 变异验证：把准备闸恢复为等待 completion，定向运行“准备完成后释放”用例，1 条失败；已逐字节还原源文件后跑完整相关 4 文件，15 条通过。变异日志 `/tmp/ux6-i4-gate-mutation.log`。
- 原外部执行用例在沙箱内首先被 `tempHome` 的监听预检阻断。仅为诊断，临时使用无监听的临时目录并输出最终状态：输入已出队、真实外部任务已建立；后续执行因 `listen EPERM: operation not permitted 127.0.0.1` 失败，宿主回到 idle，平台队列为空。此诊断没有证明外部执行成功；临时改动已原样还原。日志 `/tmp/ux6-i4-external-state.log`，原用例必须由指挥在真实环境复验。

### 5. Workflow 脚手架：main 已有缺失引用

`git show main:packages/topos-cli/test/commands/scaffold.test.ts` 返回 128，确认该路径在 main 同样不存在；当前验收测试仍读取它，触发 ENOENT。按指挥“main 也失败则不动”的裁决保留测试原文件。本轮定向运行结果为 2 通过 / 1 失败，失败仍是同一缺失路径，没有过滤、跳过或补造文件。证据 `/tmp/ux6-i4-main-scaffold.log`、`/tmp/ux6-i4-workflow.log`。

### 接口与验证

公共包入口和插件契约没有新增或修改；仅新增宿主内部 `serializeSessionPreparation`，为内部 `submitSessionOperation` 的 dispatch 回调补充准备完成通知，并给私有 `dispatchInput` 增加可选回调。目标插件 manifest 恢复既有后台服务声明形状。

| 包                         | typecheck | lint   | 定向测试结果                                                               |
| -------------------------- | --------- | ------ | -------------------------------------------------------------------------- |
| `@topos/plugin-acceptance` | 退出 0    | 退出 0 | 8 文件 43 条通过；另原外部用例受监听权限阻断，Workflow 2 通过 / 1 存量失败 |
| `@topos/host`              | 退出 0    | 退出 0 | 会话准备闸、幂等、历史接线及搜索共 4 文件 15 条通过                        |
| `@topos/plugin-goal`       | 退出 0    | 退出 0 | 整包 2 文件 5 条通过                                                       |

实际命令与日志：

- 三个包分别执行 `pnpm --filter <包名> typecheck`、`pnpm --filter <包名> lint`，全部退出 0；机器可读结果 `/tmp/ux6-i4-static-results.json`。
- `pnpm --filter @topos/plugin-acceptance exec vitest run test/catalog/control-contract.test.ts test/catalog/provider-lifecycle.test.ts test/cli/automation-command-wire.test.ts test/catalog/full-activation.test.ts test/package/platform-plugin-ownership.test.ts test/package/platform-neutral-vocabulary.test.ts test/package/tool-descriptor-coverage.test.ts test/package/plugin-no-platform-layout.test.ts`：8 文件 43 条通过，退出 0；`/tmp/ux6-i4-acceptance-final.log`。
- `pnpm --filter @topos/host exec vitest run test/session-operation-gate.test.ts test/input-idempotency.test.ts test/history/history-wire.test.ts test/history/history-search.test.ts`：4 文件 15 条通过，退出 0；`/tmp/ux6-i4-host-final.log`。
- `pnpm --filter @topos/plugin-goal test`：2 文件 5 条通过，退出 0；`/tmp/ux6-i4-goal-tests.log`。
- `pnpm --filter @topos/plugin-acceptance exec vitest run test/host/external-session-input/external-queue-release.test.ts`：退出 1，沙箱监听预检失败；`/tmp/ux6-i4-external.log`。
- `pnpm --filter @topos/plugin-acceptance exec vitest run test/cli/workflow-scaffold-wire.test.ts`：退出 1，2 通过 / 1 存量缺失路径失败；`/tmp/ux6-i4-workflow.log`。

### 待真实环境复验与未完成项

- 必须复验 `packages/topos-plugin-acceptance/test/host/external-session-input/external-queue-release.test.ts`：确认整条外部进程、提示交付、完成事件与原目录继承成功；本轮只证明锁死锁已由可运行的回归杀死、排队后的真实任务已进入执行前置，不能声称原用例已通过。
- `packages/topos-plugin-acceptance/test/cli/workflow-scaffold-wire.test.ts` 的缺失脚手架引用属于 main 存量，按裁决未处理；全量转绿仍会受其阻挡。
- 无新增待裁决问题；不把本节定向通过替代真实环境验收全包结果。`node ./node_modules/@fantasticit/sumi/dist/bin.js run check` 退出 0（`PASS check#r20261127062611156-5051f0`，delta）；仅有既有 control/渠道 manifest 的受保护路径信息项，未产生阻断或放行修改。完整日志 `/tmp/ux6-i4-sumi.log`。

### 收尾 5：审计等待期间的后继输入与历史互斥

指挥已在真实环境确认上一轮 `external-queue-release` 通过，验收包 external-session-input/catalog/cli 共 54 文件仅剩 Workflow 存量 1 条失败；本节接续宿主整包暴露的审计等待回归。

- **根因**：Q1 的提交准备闸跨过了 `dispatchInput → reserveAuditedRun → noteSandboxGovernance` 的异步审计等待。上一轮的 `prepared` 通知位于 driver 调用后，无法覆盖审计挂起这一段。第二条提交停在 `serializeSessionOperation` 的前驱 tail，尚未进入 `submitHostInput` 或排队判据，因此 auditing 仍为 1、队列仍为空。新增无监听真实 Host 回归修前稳定失败，日志 `/tmp/ux6-i5-red.log`（1 失败 / 4 通过）；与指挥的 main 通过、撤回上一轮 host/src 仍失败证据一致。
- **修复**：`reserveAuditedRun` 在同步建立派发位与预算预留后、等待审计前通知准备完成，释放提交准备闸。后继输入通过既有 backlog 判据进入队列；第一条提交自身仍等待原审计及运行 Promise，审计失败仍不会进入 driver。删除 driver 后的过晚通知，避免两处释放口径。当前会话 phase 由预留函数直接读取，移除调用方重复读取的 phase 参数；均为宿主内部接口，公共包入口、插件契约不变。
- **历史互斥**：准备过程仍与历史提交共用原串行闸；释放后，预留派发位的 `dispatchingId` 保持到运行收尾。`history-commit` 仍通过原串行闸并调用原 `assertHistoryIdle`，即使 phase 尚为 idle、队列尚为空，也因派发位拒绝历史修改。新回归同时断言审计期间无 driver 启动、第二条只排队不重复审计、历史操作得到 `HISTORY_BUSY`、审计放行后两条输入按序执行。既有串行闸与历史用例均保留。
- **原断言诊断**：直接运行原审计文件受沙箱监听预检阻断，3 条失败，日志 `/tmp/ux6-i5-original-sandbox.log`。仅为诊断，临时让 `withHost` 使用无监听预检的临时目录，原 `sandbox-audit-driver.test.ts` 文件、三个断言组及全部超时均未修改，结果 3/3 通过；随后夹具逐字节还原。日志 `/tmp/ux6-i5-original-without-port-probe.log`。该诊断不冒充原夹具下整包通过。

本轮验证（不修改原审计用例断言、不放宽超时、不跳过失败文件）：

| 范围                 | 命令                                                                                                                                                                                 | 结果与证据                                                                                                                                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 宿主类型             | `pnpm --filter @topos/host typecheck`                                                                                                                                                | 退出 0；`/tmp/ux6-i5-typecheck.log`                                                                                                                                                                                               |
| 宿主 lint            | `pnpm --filter @topos/host lint`                                                                                                                                                     | 退出 0；`/tmp/ux6-i5-lint.log`                                                                                                                                                                                                    |
| 提交准备、幂等、历史 | `pnpm --filter @topos/host exec vitest run test/session-operation-gate.test.ts test/input-idempotency.test.ts test/history/history-wire.test.ts test/history/history-search.test.ts` | 4 文件 16 条通过，退出 0；还原变异后最终日志 `/tmp/ux6-i5-final-targeted.log`                                                                                                                                                     |
| 原审计文件           | `pnpm --filter @topos/host exec vitest run test/sandbox-audit-driver.test.ts`                                                                                                        | 原夹具下 3 条监听预检失败；临时免端口预检诊断下原断言 3/3 通过，夹具已还原，不能代替真实环境复验                                                                                                                                  |
| 宿主整包             | `pnpm --filter @topos/host test -- --reporter=json --outputFile=/tmp/ux6-i5-host-full-results.json`                                                                                  | 262 文件：142 通过、120 失败；1291 条：628 通过、663 失败，另 5 个未处理监听 EPERM，退出 1；`/tmp/ux6-i5-host-full.log`。本次使用默认文本报告，统计从该原始文本提取到 `/tmp/ux6-i5-host-summary.json`，没有声称得到原生 JSON 报告 |

- **变异**：临时删除 `reserveAuditedRun` 审计前的 `prepared` 通知，定向运行新增审计等待回归，1 条失败（后继输入未返回）；源文件已逐字节还原。日志 `/tmp/ux6-i5-mutation.log`；还原后重新运行完整相关 4 文件 16 条通过。
- **整包失败归因**：绝大多数由 `tempHome` 的监听预检拒绝；`deferred-plugin-providers`、`single-instance-race` 直接报监听 EPERM。另 `client-slot-release` 两条、`gates`、`model-channel-rpc`、`model-channel-e2e` 因监听异常导致等待超时，Vitest 的 5 个未处理异常逐条归属这些文件；`model-channel-e2e` 还报服务未启动的关闭错误。没有把超时本身当环境证据，而是核对到同文件的 `listen EPERM`。全部失败明细 `/tmp/ux6-i5-host-failures.json`，未发现新的非环境断言失败。
- **真实环境交接**：优先原样复验 `test/sandbox-audit-driver.test.ts`，再跑宿主整包；本轮沙箱结果不能宣称全量转绿。上一轮外部执行已由指挥确认通过，Workflow 存量保持既有裁决。本轮不新增依赖、公共契约或视觉场景，不提交。

整包待真实环境复验的完整 120 文件清单（路径相对 `packages/topos-host/`）：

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
test/model-channel-e2e.test.ts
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

`node ./node_modules/@fantasticit/sumi/dist/bin.js run check` 退出 0（`PASS check#r20261127063749401-b4bd34`，delta），仅有既有受保护路径信息项。日志 `/tmp/ux6-i5-sumi.log`。原审计用例及临时诊断夹具最终均无改动，暂存区为空。

## 发行目录摘要不一致（收尾 6）

基线为集成分支 `866fbbeac`。本轮没有修改 loader、摘要算法、结构校验开关或守卫，没有提交；已有未跟踪的 `packages/topos-plugin-runtime/probe.tmp.mjs` 属指挥探针，保留原样。

### 根因与逐文件证据

- 原发行物严格探测：候选 0、拒绝 46，全部 `PLUGIN_DEPENDENCY_DIGEST_MISMATCH`。随后用原 `stagePluginCatalog` 新建独立暂存目录，封存后立即严格探测为候选 46、拒绝 0，证明复制和原始摘要计算自洽，也排除必须依赖陈旧构建缓存才触发的问题。
- 对这份新目录执行原 `buildSidecar` 收尾调用的 `selectNativeDependencies`，严格探测立即变为候选 0、拒绝 46。封存摘要为 `sha256:b4a5e5603e1b22f3ab2d03e842f571365651d23dc36b1991fe64804b4263f285`；筛选后为 `sha256:2919e16bdf5340278e5c5e8f497990978728dc2f986c86b0415b69edb26b6928`。原损坏发行物重复计算也稳定得到后者，非摘要算法随机性。
- 裁剪前后逐文件核对内容 SHA-256 和可执行位：208 个文件全部为删除，0 个已有文件字节/权限修改；全部来自 `node-pty`。分布为 `deps` 178 个、`third_party/conpty` 4 个、`prebuilds/win32-arm64` 12 个、`prebuilds/win32-x64` 12 个、`prebuilds/darwin-x64` 2 个。`node-addon-api` 及其他依赖未发生变化。本次目标为 darwin-arm64；原平台筛选删除其他平台的内容是必要行为，错误在于它发生在 catalog 封存之后。
- 日志 `/tmp/ux6-i6-diagnostic.log`；完整逐文件差异（含裁剪前摘要/可执行位）`/tmp/ux6-i6-file-diff.json`；独立诊断目录路径 `/tmp/ux6-i6-before-root.txt`。

### 实现与公共接口

- `StageWorkspaceBundledPluginCatalogOptions` 新增可选 `prepareRuntimeDependencies(catalogRoot): void | Promise<void>`。在全部依赖复制完成后、公共依赖摘要及各插件内容寻址摘要计算前执行；未提供时保留原暂存行为。该口子属于构建期公开 API，由受信组合根使用，不从插件 manifest 注入，也不在 loader 或运行期执行。
- 桌面 `stagePluginCatalog` 将目标平台的原生筛选接到此口子，保证所有内容变换先于摘要封存。`buildSidecar` 末尾只再筛选不带 catalog 摘要的 sidecar，不再修改已封存 catalog。目标缺少原生文件时的失败保护、全发行物原生文件头门禁、默认完整内容校验均保持。
- 新增回归使用同时含目标/异平台 prebuilds、本机构建目录与开发依赖目录的合成原生包：暂存整备后摘要自洽，重复整备不再改变摘要，严格候选加载成功；随后篡改保留的原生文件仍得到 `PLUGIN_DEPENDENCY_DIGEST_MISMATCH`。修前为真实摘要断言失败（1 失败 / 2 通过），日志 `/tmp/ux6-i6-red.log`。

### 验证结果

| 范围         | 实际命令                                                                                                                                                                                                                   | 结果                                                                                                                                                                                                                                                       |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 真实桌面准备 | `cd packages/topos-desktop && node scripts/prepare-bundle.mjs`                                                                                                                                                             | 退出 0，目标 `aarch64-apple-darwin`；运行时闭包、应用、sidecar 及 catalog 均重新准备，原生文件头门禁通过；日志 `/tmp/ux6-i6-prepare.log`                                                                                                                   |
| 完整内容校验 | 通过 dist 的 `parseBundledPluginCatalog`、`pluginPackageDigest` 和默认 `loadBundledPluginCandidates` 探测刚生成的真实目录                                                                                                  | 46 个目录条目，候选 46、拒绝 0，拒绝代码空；记录摘要与实际摘要同为 `sha256:2919e16bdf5340278e5c5e8f497990978728dc2f986c86b0415b69edb26b6928`，只保留 darwin-arm64 prebuilds。日志 `/tmp/ux6-i6-probe-final.log`，结构化结果 `/tmp/ux6-i6-probe-final.json` |
| 运行时回归   | `pnpm --filter @topos/plugin-runtime exec vitest run test/workspace-catalog-source-maps.test.ts test/workspace-catalog.test.ts test/package-digest.test.ts test/runtime-dependencies.test.ts test/bundled-catalog.test.ts` | 5 文件 26 条通过，退出 0；变异还原后日志 `/tmp/ux6-i6-runtime-final.log`                                                                                                                                                                                   |
| 桌面打包回归 | `pnpm --filter topos-desktop exec vitest run test/stage-native-dependencies.test.ts test/native-binary-gate.test.ts test/incremental-build.test.ts`                                                                        | 3 文件 29 条通过，退出 0；`/tmp/ux6-i6-desktop-tests.log`                                                                                                                                                                                                  |
| 两包静态检查 | `pnpm --filter @topos/plugin-runtime typecheck`、`lint`；`pnpm --filter topos-desktop typecheck`、`lint`                                                                                                                   | 全部退出 0；`/tmp/ux6-i6-plugin-runtime-{typecheck,lint}.log`、`/tmp/ux6-i6-topos-desktop-{typecheck,lint}.log`                                                                                                                                            |

- 变异：临时删除 `await options.prepareRuntimeDependencies?.(resolvedCatalog)`，定向原生依赖回归 1 条失败，错误为摘要不一致；已逐字节还原，再跑相关 5 文件 26 条通过。日志 `/tmp/ux6-i6-mutation.log`。新用例同时确认事后篡改仍被拒绝，没有关闭校验或改用 structural。
- 未新增依赖、未修改锁文件、未修改守卫或默认启用策略，没有提交。实际准备成功与严格候选恢复已验证；本轮没有启动桌面 GUI，插件页及侧栏最终显示仍由指挥启动应用确认，不将候选发现结果冒充视觉验收。Windows 只执行了合成原生目标/文件头用例，没有制作 Windows 安装包。

`node ./node_modules/@fantasticit/sumi/dist/bin.js run check` 退出 0（`PASS check#r20261127071116090-928f50`，delta），仅有既有受保护路径信息项；日志 `/tmp/ux6-i6-sumi.log`。暂存区为空，未提交。

## Q 合入整合（收尾 8）

本轮按指挥提供的 `prep4.log`、`test4.log`、`build4.log` 定位。原日志仅只读使用，已分别保留为 `/tmp/ux6-i8-supplied-{prep,test,build}.log` 后删除仓库根副本，未提交。没有新增视觉场景或原型样本数据；本轮是已批准界面的契约、接线、模块边界和交互回归修复，未制作安装包或进行真机视觉验收。

### 根因与修复

1. **设置贡献未同步强契约**：逐包用现有 `parseToposPluginManifest` 扫描，定位 6 个无效插件。`browser-operation`、`history-import`、`local-inference`、`local-input` 的第一个 pane 均缺 `description`；`browser-operation` 的 `browser-task`、`local-input` 的 `capture-workspace`、`image-generation` 的 `image-editor` 使用了 conversation-tab 禁止的 panel 布局；`voice-input` 的 `voice-transcription` 是 composer-addon，却携带仅允许 pane 使用的 description。补齐必填说明、按契约改 page、删除非法元数据，并同步各插件自己的 surface 定义。契约解析器和校验判据未改；修后全体插件 manifest 扫描 invalid=0。
2. **26 处边界违规与三组循环**：任务控制/视图类型从 conversation/model 公开入口导出，UI 组件从 feature 入口导出；壳层不再深引私有文件或 CSS。侧栏小段 notice 样式移回壳自身，保留相同主题 token。DOM 图片导出从纯 model 移到 transcript UI；模型错误说明通过 UI 注入本地化 fallback。通用异步资源 hook 和结构化请求作用域移到 shared；模型页不再依赖 conversation 内部上下文，原生界面也不再跨依赖 preferences。原生窗口生命周期 hook 移到 UI，并使用既有 desktop-system 适配器；纯工作面归属逻辑仍留在 application。任务提醒组件由 app 组合根注入，不引入反向 feature 依赖。
3. **循环拆分**：TaskSession、TaskManagement 的 context/轻 hook 与装配 Provider 分离，内部使用 context 文件，避免 Provider→对话框→Provider。LiveState 类型移到纯类型模块，历史快照 helper 接收 reducer 函数而不反向 import reducer；布局 hook 只接实际使用的最小 props。包括类型边和 CSS 的循环检查通过。`module-boundaries.test.ts` 及其守卫实现均无修改，边界 16 条全部通过。
4. **四条队列失败的共同根因**：缺失偏好响应被当作文档后，侧栏访问 `.value.style` 抛异常并卸载整棵 App，队列节点和 RPC 因而消失；并非队列协议或断言过时。对缺失文档值保留空态/默认呈现，避免读取缺失层级。原队列 6 条（含四条失败项）和全部原断言通过，没有改队列用例。
5. **安全规则保存的焦点竞争**：EditorDialog 的延迟入场回调在用户已聚焦工具输入框时，再把焦点移到第一个下拉输入；随后按键落错位置，工具为空导致保存禁用。临时诊断捕获到入场前焦点位于工具框、随后实际焦点转到 combobox，日志 `/tmp/ux6-i8-security-focus.log`。现在入场回调保留弹窗内已有焦点，初始定位排除 readonly 输入。新增直接触发入场回调的确定性回归，修前稳定红、修后绿；原安全规则 9 条断言未修改，未增加超时。界面不新增流程或视觉状态。
6. **插件整包补充问题**：四包 image-understanding/subagent/work/workflow 的根别名吞掉了新增 `@topos/core/plugin-control` 子入口，补公开子入口源码别名并置于根别名前，整包复验均通过。邮件插件入口精确登记列表漏了已声明并真实接线的 `mail-draft` surface，只追加该合法贡献，原五项精确断言全部保留。伙伴发送失败后 Ant Button 内部加载动画仍拦截已启用按钮，诊断显示 disabled 已移除但 ant-btn-loading 仍在；改用已有 WaitButton，以业务 waiting 单一状态控制重试，原幂等与真实存储断言不改。技能复制流程原测试只等复制写回，随后的阅读器磁盘 RPC 仍在途；补等待真实 pending 集合，不放宽默认超时、不改持久化或公开来源保护断言。

### 公共接口与接线

- conversation 的 model/UI 入口增加任务控制、视图、侧栏及管理 hook 的已有公开导出；preferences 入口公开 LocaleSettings。现有 App 包任务运行时类型仍通过 feature 公开契约导出。
- 新增 shared 的 RequestCall、useResource 和 ScopedRequestProvider/useScopedRequest，均为通用 UI 请求契约，不接触宿主内部路径或插件身份。原 usePreferenceResource 公开入口保持兼容转出。
- TaskIslandProvider 增加可选 attention 渲染组件，由实际 app 组合根注入原 TaskAttention；提醒的 RPC 与归属字段保持原样。模型设置消费同一真实任务请求作用域，没有新增平台 RPC。
- 包 manifest 按既有契约修正，没有新增依赖、修改锁文件、关闭校验或修改守卫。

### 守卫发现的增量及处置理由

沿用指挥此前五项裁决，守卫判据保持原样：

- embedded-surface-entry 实际拿到 undefined 的原因是新增默认停用项未激活，并非 surface 丢接线。检查前先断言发行清单的默认停用项确实 disabled，再以真实 catalog.entries 身份集合显式全部启用，随后逐项检查原 entry/export/文件存在性；没有过滤失败项或修改默认启用策略。
- 词汇守卫原命中 92 处：82 处“终端”是平台 TTY、CLI、进程等通用语；4 处“工作区资料”是通用文件/日志接口；5 处“本机模型”是通用模型来源；1 处“扫描本机”是存储扫描空态。这些平台能力在不安装对应插件时也成立，因此保留平台文字。terminal、development、local-inference 的 surface 标题分别对齐各自已存在的 capability 名称“工作区命令终端”“开发工作台”“本机模型服务管理”，使插件声明只占用专属概念；external-agent 的 internalTerms 移除通用“本机发现”“扫描本机”，保留真正专属“外部 Agent”。逐文件原命中及理由记录于 `/tmp/ux6-i8-vocabulary-collisions.json`，没有平台同义改写。
- ownership 的另一命中是进程监视 gallery 的操作系统内存局部字段 memory 与插件身份撞名，改为 residentSize，同步 dataIndex、排序器和读取，不改变展示值或行为。存储扫描空态命中由前述插件专属词收窄一并解决。
- 修后上述三个目标文件合计 26 条通过，日志 `/tmp/ux6-i8-guard-fixes.log`。新的全体 package/catalog 检查结果见下。

### 验证结果

| 范围                 | 命令与结果                                                                                                                                          | 证据                                                                                           |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 桌面实际准备         | `cd packages/topos-desktop && node scripts/prepare-bundle.mjs` 退出 0；运行期间输入有后续格式化变化，按机制不写缓存戳                               | `/tmp/ux6-i8-prepare.log`                                                                      |
| 最终发行目录         | 三个标题调整插件重新 build 退出 0，再用同一 stagePluginCatalog 实现重铺；dist 默认完整校验探测 46 条目、46 候选、0 拒绝                             | `/tmp/ux6-i8-extra-build.log`、`/tmp/ux6-i8-restage-probe.log`、`/tmp/ux6-i8-probe-final.json` |
| 验收 package/catalog | `pnpm --filter @topos/plugin-acceptance exec vitest run test/package test/catalog`：60 文件、307 条通过，退出 0；完整执行后台依赖闭包，不需监听端口 | `/tmp/ux6-i8-acceptance-final.log`                                                             |
| App 整包             | `pnpm --filter @topos/app exec vitest run`：102 文件、395 条全部通过                                                                                | `/tmp/ux6-i8-app-final.log`                                                                    |
| 最后 gallery 改动    | 原两文件定向复验：2 文件、27 条通过，含亮暗组件渲染及弹窗焦点                                                                                       | `/tmp/ux6-i8-gallery-final.log`                                                                |
| 焦点失效模式         | 新回归修前 1 条红；删除保留现有焦点分支的变异 1 条红；逐字节恢复后原安全规则和新回归 2 文件、10 条通过                                              | `/tmp/ux6-i8-focus-red.log`、`/tmp/ux6-i8-focus-mutation.log`、`/tmp/ux6-i8-focus-final.log`   |

最终公共依赖记录与实际摘要一致：`sha256:37dd184c528b946650794fa1a4342531d274a737634a2ff048fae9cb2bc8f3ac`，没有关闭校验或改用 structural。

全仓静态检查按真实 workspace 枚举：packages 内 63 包的 typecheck/lint 共 126 条，另补 tools 的两条，共 64 包 128 条命令；最终结果汇总 `/tmp/ux6-i8-static-complete-results.json`。以下插件均使用 `pnpm --filter <包名> exec vitest run` 整包执行；表中保留原有 skip，不新增 skip 或延长超时。

| 插件包                            | 文件结果                                  | 用例结果                                  | 退出码 | 日志                                                |
| --------------------------------- | ----------------------------------------- | ----------------------------------------- | ------ | --------------------------------------------------- |
| @topos/assistant-channel-dingtalk | 1 passed (1)                              | 1 passed (1)                              | 0      | `/tmp/ux6-i8-plugin-assistant-channel-dingtalk.log` |
| @topos/assistant-channel-discord  | 1 passed (1)                              | 1 passed (1)                              | 0      | `/tmp/ux6-i8-plugin-assistant-channel-discord.log`  |
| @topos/assistant-channel-slack    | 1 passed (1)                              | 1 passed (1)                              | 0      | `/tmp/ux6-i8-plugin-assistant-channel-slack.log`    |
| @topos/assistant-channel-telegram | 1 passed (1)                              | 2 passed (2)                              | 0      | `/tmp/ux6-i8-plugin-assistant-channel-telegram.log` |
| @topos/connector-canva            | 2 passed (2)                              | 2 passed (2)                              | 0      | `/tmp/ux6-i8-plugin-connector-canva.log`            |
| @topos/connector-feishu           | 9 passed (9)                              | 23 passed (23)                            | 0      | `/tmp/ux6-i8-plugin-connector-feishu.log`           |
| @topos/connector-github           | 3 passed (3)                              | 6 passed (6)                              | 0      | `/tmp/ux6-i8-plugin-connector-github.log`           |
| @topos/connector-netease-mail     | 7 passed (7)                              | 19 passed (19)                            | 0      | `/tmp/ux6-i8-retest-connector-netease-mail.log`     |
| @topos/connector-notion           | 2 passed (2)                              | 2 passed (2)                              | 0      | `/tmp/ux6-i8-plugin-connector-notion.log`           |
| @topos/connector-tencent-meeting  | 4 passed (4)                              | 8 passed (8)                              | 0      | `/tmp/ux6-i8-plugin-connector-tencent-meeting.log`  |
| @topos/plugin-app-theme           | 25 passed (25)                            | 164 passed (164)                          | 0      | `/tmp/ux6-i8-plugin-plugin-app-theme.log`           |
| @topos/plugin-artifact            | 42 passed (42)                            | 329 passed (329)                          | 0      | `/tmp/ux6-i8-plugin-plugin-artifact.log`            |
| @topos/plugin-assistant-channels  | 1 failed ； 23 passed (24)                | 1 failed ； 75 passed (76)                | 1      | `/tmp/ux6-i8-assistant-final-test.log`              |
| @topos/plugin-automation          | 42 passed (42)                            | 476 passed (476)                          | 0      | `/tmp/ux6-i8-plugin-plugin-automation.log`          |
| @topos/plugin-browser-operation   | 6 passed (6)                              | 8 passed (8)                              | 0      | `/tmp/ux6-i8-plugin-plugin-browser-operation.log`   |
| @topos/plugin-calendar            | 5 passed (5)                              | 12 passed (12)                            | 0      | `/tmp/ux6-i8-plugin-plugin-calendar.log`            |
| @topos/plugin-code-intelligence   | 4 passed (4)                              | 4 passed (4)                              | 0      | `/tmp/ux6-i8-plugin-plugin-code-intelligence.log`   |
| @topos/plugin-companions          | 8 passed (8)                              | 30 passed (30)                            | 0      | `/tmp/ux6-i8-companions-final.log`                  |
| @topos/plugin-context             | 24 passed (24)                            | 183 passed (183)                          | 0      | `/tmp/ux6-i8-plugin-plugin-context.log`             |
| @topos/plugin-development         | 6 passed (6)                              | 10 passed (10)                            | 0      | `/tmp/ux6-i8-meta-plugin-development-test.log`      |
| @topos/plugin-document-render     | 6 passed (6)                              | 27 passed (27)                            | 0      | `/tmp/ux6-i8-plugin-plugin-document-render.log`     |
| @topos/plugin-document-workshop   | 5 passed (5)                              | 5 passed (5)                              | 0      | `/tmp/ux6-i8-plugin-plugin-document-workshop.log`   |
| @topos/plugin-external-agent      | 3 failed ； 114 passed ； 1 skipped (118) | 3 failed ； 597 passed ； 3 skipped (603) | 1      | `/tmp/ux6-i8-plugin-plugin-external-agent.log`      |
| @topos/plugin-goal                | 3 passed (3)                              | 6 passed (6)                              | 0      | `/tmp/ux6-i8-plugin-plugin-goal.log`                |
| @topos/plugin-history-import      | 6 passed (6)                              | 8 passed (8)                              | 0      | `/tmp/ux6-i8-plugin-plugin-history-import.log`      |
| @topos/plugin-image-generation    | 7 passed (7)                              | 24 passed (24)                            | 0      | `/tmp/ux6-i8-plugin-plugin-image-generation.log`    |
| @topos/plugin-image-understanding | 5 passed (5)                              | 22 passed (22)                            | 0      | `/tmp/ux6-i8-retest-plugin-image-understanding.log` |
| @topos/plugin-learning            | 5 passed (5)                              | 5 passed (5)                              | 0      | `/tmp/ux6-i8-plugin-plugin-learning.log`            |
| @topos/plugin-local-inference     | 5 passed (5)                              | 9 passed (9)                              | 0      | `/tmp/ux6-i8-meta-plugin-local-inference-test.log`  |
| @topos/plugin-local-input         | 4 passed (4)                              | 5 passed (5)                              | 0      | `/tmp/ux6-i8-plugin-plugin-local-input.log`         |
| @topos/plugin-mcp                 | 18 passed (18)                            | 96 passed (96)                            | 0      | `/tmp/ux6-i8-plugin-plugin-mcp.log`                 |
| @topos/plugin-memory              | 44 passed (44)                            | 320 passed (320)                          | 0      | `/tmp/ux6-i8-plugin-plugin-memory.log`              |
| @topos/plugin-side-inquiry        | 5 passed (5)                              | 5 passed (5)                              | 0      | `/tmp/ux6-i8-plugin-plugin-side-inquiry.log`        |
| @topos/plugin-skill               | 52 passed (52)                            | 344 passed (344)                          | 0      | `/tmp/ux6-i8-skill-final.log`                       |
| @topos/plugin-ssh                 | 4 passed (4)                              | 4 passed (4)                              | 0      | `/tmp/ux6-i8-plugin-plugin-ssh.log`                 |
| @topos/plugin-subagent            | 41 passed (41)                            | 223 passed (223)                          | 0      | `/tmp/ux6-i8-retest-plugin-subagent.log`            |
| @topos/plugin-team                | 72 passed (72)                            | 676 passed (676)                          | 0      | `/tmp/ux6-i8-plugin-plugin-team.log`                |
| @topos/plugin-terminal            | 5 passed (5)                              | 7 passed (7)                              | 0      | `/tmp/ux6-i8-meta-plugin-terminal-test.log`         |
| @topos/plugin-trajectory          | 2 passed (2)                              | 3 passed (3)                              | 0      | `/tmp/ux6-i8-plugin-plugin-trajectory.log`          |
| @topos/plugin-voice-input         | 7 passed (7)                              | 12 passed (12)                            | 0      | `/tmp/ux6-i8-plugin-plugin-voice-input.log`         |
| @topos/plugin-web                 | 6 failed ； 9 passed (15)                 | 24 failed ； 103 passed (127)             | 1      | `/tmp/ux6-i8-plugin-plugin-web.log`                 |
| @topos/plugin-wiki                | 6 passed (6)                              | 22 passed (22)                            | 0      | `/tmp/ux6-i8-plugin-plugin-wiki.log`                |
| @topos/plugin-work                | 49 passed (49)                            | 653 passed (653)                          | 0      | `/tmp/ux6-i8-retest-plugin-work.log`                |
| @topos/plugin-workflow            | 17 passed (17)                            | 141 passed (141)                          | 0      | `/tmp/ux6-i8-retest-plugin-workflow.log`            |

全包结果为 41 包退出 0，3 包非零；其中 2 包涉及监听限制，另一包为下述原有静态路径守卫。

### 需真实环境复验与待裁决

需解除沙箱监听限制后原样复验的 8 文件（错误均为 listen EPERM）：

- `packages/topos-plugin-external-agent/test/node/message-bridge-config.test.ts`
- `packages/topos-plugin-external-agent/test/node/message-bridge.test.ts`
- `packages/topos-plugin-web/test/fetch-tool.test.ts`
- `packages/topos-plugin-web/test/fetch.test.ts`
- `packages/topos-plugin-web/test/provider-deepseek.test.ts`
- `packages/topos-plugin-web/test/route.test.ts`
- `packages/topos-plugin-web/test/routed-http.test.ts`
- `packages/topos-plugin-web/test/runtime.test.ts`

external-agent 首轮并行整包中的 workspace 超时，原样单独复验 1 文件 2 条通过（`/tmp/ux6-i8-external-workspace.log`），没有修改实现、断言或超时；不把这条算作端口限制。web 为 6 文件 24 条失败及 24 条相同监听错误，没有跳过剩余执行。

**待指挥裁决一条旧静态守卫**：`packages/topos-plugin-assistant-channels/test/package/standalone-surface.test.ts` 的“连接管理浮层进入应用级浮层账本”仅读 ConnectorCenter.tsx、ConnectorSetup.tsx，要求字面 AppOverlay import。R3 已把真实浮层委托至 ConnectorDetail.tsx，后者直接使用公开 AppModal，内联分支不登记浮层。没有为满足文本匹配加入无用 import、搬回组合代码，也没有改守卫。新增真实消费者行为用例 `test/surface/ui/connector-detail-overlay.test.tsx` 验证非内联登记、切回内联释放、重新打开登记及卸载释放，1 条通过（`/tmp/ux6-i8-overlay-proof.log`）。建议指挥裁决将真实委托组件纳入检查并保持账本/禁裸浮层判据，或以真实账本行为检查替换陈旧路径要求；本轮不自行改守卫放行。

没有新增公共 RPC、依赖或锁文件变更；没有提交。候选发现和 jsdom 组件证据不代表真机桌面启动、原生材质或视觉验收。

`node ./node_modules/@fantasticit/sumi/dist/bin.js run check` 退出 0（`PASS check#r20261127113252561-1b9785`，delta），仅有既有受保护路径信息项；日志 `/tmp/ux6-i8-sumi.log`。工作区仅改文件，暂存区为空；三个指挥日志副本已删除。

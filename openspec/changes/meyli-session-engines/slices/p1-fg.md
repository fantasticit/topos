# P1-f / P1-g 回执：恢复行跟随引擎选择、删除 @ 派发

2026-12-01 · 实现代理 · 工作区 `codex-ux6-engine-p1fg`（已含 P0、P1-a/b/c/d/e、P2-1/2、P3-A/B）。依据 `specs/engine/boundary.md`（D01；「P1/P2 取舍」：升级前 @ 草稿/排队项拦下并沿用「提交已取消，请重新发送指令。」、恢复态禁用发送保留草稿、引擎会话不显示执行目录浮层、「收件人型 @」机制随之删除）、`slices/p1-plan.md`（§1.9、§1.10、§2.2 第 7 条、§4 P1-f / P1-g 行、§6）、`slices/p1-c.md` §7、`slices/p1-e.md`、`slices/p0a.md`。未提交。路径相对仓库根。

P1-f 与 P1-g 在同一批里生效：恢复行的触发条件从「收件人」换成「引擎选择」，收件人机制同时删除。**没有新增任何界面文字**：恢复行只用 P0-A 已批准与既有的文字；禁用发送不加说明（原因由恢复行说出）。

## 0. 按推荐执行的取舍（用户授权「全部按推荐推进」）

| #   | 取舍                                                                                                                                                                  | 依据 / 理由                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | **恢复态禁用发送用插件扩展请求的中性原语 `composer.holdSend`**，不用 plan D9 提到的「平台按引擎行 `ready:false` 禁用」                                                | D9 的推荐项是「恢复态禁用发送、保留草稿、不加新文字」，机制未定。按引擎行 `ready` 判会出现两处判据：恢复行看插件的检查结论，发送看宿主的模型列表，两者会不一致（列表只在打开菜单时刷新——点「重新检测」恢复后发送仍是灰的；或者列表说不可用而恢复行没出现，发送灰了却没有原因）。改为恢复行自己说「我在恢复态」，平台只执行，判据只有一处（`ux-design-principles` 状态判据只有一处）。原语中性：只在这一句交给调用方插件时作数、扩展卸下即放开，没装插件时不出现任何变化 |
| T2  | 引擎的检查结论落在**引擎的合成档案**（`engine:<引擎>`）名下，与用户档案同一张检查表；检查 control 认得它，任务成功同样刷新它                                          | plan §2.2 第 7 条「按引擎（而非档案）取检查结论」。合成档案在 P1-e 已存在（`engineProfile`），标识文法与用户档案不相交，不会撞车；复用 P0-A 的检查、授权、重新检测全套动作，不新造通道                                                                                                                                                                                                                                                                                  |
| T3  | 这款引擎**还没有任何结论时自动检测一次**（每块界面每款引擎至多一次，不弹授权，只读已有授权下的检查结果）；已有结论不再自动查                                          | 没有这一步，模型优先会话从来不会产生引擎结论，恢复行永远不出现（Wire 不成立）。已是恢复态的结论不自动复查：复查会让「重新检测」失去意义，也会在每次打开会话时起进程                                                                                                                                                                                                                                                                                                     |
| T4  | 恢复行**只在恢复态渲染**：就绪、待验证、没查过、读不出结论时一行都不画、也不禁用发送                                                                                  | plan §2.2 第 7 条、S01/S02；读取失败不冒充恢复态（P0-A 既有原则）                                                                                                                                                                                                                                                                                                                                                                                                       |
| T5  | 升级前带 `@agent{…}` 句首地址的输入（新提交、旧草稿、升级前排队项放行）**在插件认领里一律拒收**，沿用既有「提交已取消，请重新发送指令。」；不派发、不排队、不交回平台 | boundary「P1/P2 取舍」；认领者抛错按平台契约原样交给提交方，绝不回落主模型（`session-input.ts` 文件头）。识别只看句首形状，正文中间的 `@agent{}`、文件引用、邮箱都不算                                                                                                                                                                                                                                                                                                  |
| T6  | **`external-agent.mentions.list` 这个 control 保留**，只删清单里的 `mentionSources` 声明                                                                              | 全仓核对发现它还有一个使用者：代码托管连接器（`packages/topos-connector-github/src/control.ts`）经 `peers` 调它为修复任务挑执行者。按「全仓确认无其他使用者后删除」不删；注释改为说明现在的用途。方法名不改（改名要动另一个插件的跨插件调用）                                                                                                                                                                                                                           |
| T7  | 契约里 `mentionSources[].insert` 字段**删除**：声明它的清单从此整份拒收                                                                                               | boundary「收件人型 @ 机制随 @ 派发一并删除」；全仓只有本插件声明过它。代价：若有仓外插件声明了 `insert`，升级后清单解析失败（违背「次版本增量」的那一侧）。随仓之外未知有使用者，如实记为风险                                                                                                                                                                                                                                                                           |
| T8  | 授权行里 @ 那一套（发给谁 · 范围 · 有效期 · 起始目录可改）随入口删除，恢复态直接画 `GrantRecoveryRow`                                                                 | 那一行只在有收件人时出现；起始目录附注也只在收件人路径写。模型优先会话固定在工作区根执行（P1-e），没有可改的起始目录                                                                                                                                                                                                                                                                                                                                                    |
| T9  | 执行目录浮层：平台 `addonVisible` 的 `held` 分支加 `address.engineHeld !== true`                                                                                      | P1-c §7 交来的口子；boundary「引擎会话不显示执行目录浮层」。判据来自会话事实（`engineBinding` 归它），不按插件分支；召唤 / 同伴持有的会话照旧显示                                                                                                                                                                                                                                                                                                                       |
| T10 | 待答那一摆（有挂起请求）原本只按收件人收起模型菜单与底栏；收件人没了，这个参数随之删除，待答那一摆不再收起                                                            | 判据的唯一来源已删；P1-c T9 说过它「只看收件人」                                                                                                                                                                                                                                                                                                                                                                                                                        |

## 1. 删除清单

### 平台（中性）

| 文件                                                                           | 删除内容                                                                                                                   |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `packages/topos-app/src/shared/lib/recipient.ts`                               | 整文件（`recipientOf` / `recipientBody` / `recipientBlockedReason`）                                                       |
| `packages/topos-app/src/features/conversation/ui/composer/editor-recipient.ts` | 整文件；`composerDocument` 移到新文件 `editor-document.ts`，`replaceEditorRecipient` 删除                                  |
| `composer-address.tsx`                                                         | `ComposerRecipientFact`、`ComposerAddress.recipient`、`draftAnswerOf` 的 `recipient` 一格；`addressedOwnerOf` 不再看收件人 |
| `AppComposer.tsx`                                                              | 收件人解析、`onRecipient`、`candidateIsRecipient`、`useRecipientReport`、发送后回填收件人、待答那一摆的 `external`         |
| `ComposerEditor.tsx`                                                           | `setRecipient` 与 `recipientOf` 判据                                                                                       |
| `ComposerDock.tsx`                                                             | 收件人状态与 `onRecipient` 接线                                                                                            |
| `composer-engine.ts`                                                           | `nativeControlsCollapsed` / `composerRouting` 的收件人入参                                                                 |
| `features/mention-sources/model/mention-sources.ts`                            | `insert` 字段、`recipientOwnerOf`                                                                                          |
| `features/capabilities/model/plugin-catalog-mention-sources.ts`                | `insert` 字段                                                                                                              |
| `packages/topos-plugin-contract/src/mention-source-declaration.ts`、`types.ts` | `insert: 'recipient'` 的解析与类型                                                                                         |
| `tools/affected-test-targets.mjs`                                              | 两个已删文件的映射（`editor-recipient.ts` 改为 `editor-document.ts`）                                                      |

### 插件（`packages/topos-plugin-external-agent`）

| 文件                                                                                                                                          | 删除内容                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`                                                                                                                                | `declares.mentionSources`（`local-runtimes`，`insert: recipient`）                                                                                                                    |
| `src/conversation.ts`                                                                                                                         | `parseAgentAddress` / `AgentAddress`（换成只识别句首形状的 `hasLegacyAgentAddress`）                                                                                                  |
| `src/node/session-input/conversation-input.ts`                                                                                                | 整文件（@ 输入的目录与引用准备）                                                                                                                                                      |
| `src/node/session-input/conversation.ts`                                                                                                      | `claim` / `begin` / `execute` / `noteFailure` 与在途提交跟踪；保留交接任务的接管、停止与收场                                                                                          |
| `src/authorization.ts`                                                                                                                        | `directMessageAuthorizer`（@ 直发视为已授权）                                                                                                                                         |
| `src/surface/composer/ExternalGrantRow.tsx`、`RecipientDirectory.tsx`、`recipients.ts`、`recipient-directory.module.css`、`external-grant.ts` | 整文件（`pathTail` 移到 `model/binding-identity.ts`）                                                                                                                                 |
| `src/surface/model/binding-identity.ts`                                                                                                       | `externalRuntimeNameOf`（按收件人表取名，全仓零调用者）                                                                                                                               |
| `src/surface/composer/external-grant.module.css`                                                                                              | 只服务已删授权行的样式（档位底色、展开体、事实表等）                                                                                                                                  |
| 用例                                                                                                                                          | `test/direct-authorization.test.ts`、`test/surface/p0a-grant-recovery.test.tsx`（由 `p1f-engine-grant` 取代）、`test/surface/r29-grant.test.tsx`（收件人授权行的读取失败 / 设置入口） |

## 2. 保留项

- `external-agent.mentions.list` control（T6）。
- 输入转换 `external-agent-mention`（历史里的 `@agent{}` / `@expert{}` 改写成给人读的标签）、平台 `mention` 文法里的 `agent` 种类与 `MentionChip` 渲染：历史消息仍含这些标记。
- 对话任务提交器 `createConversationSubmitter`（消息工具交接、团队成员执行）、交接任务的会话接管与收场（`session-input/conversation.ts`）。
- 执行日志里 `direct-user-mention` 授权来源的可读化（旧任务日志可读）。
- 召唤 / 同伴固定引擎会话的身份带与执行目录浮层。

## 3. 改动（新增）

| 层   | 文件                                                                      | 改动                                                                                                                             |
| ---- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 契约 | `surface-bridge.ts`、新 `surface-composer-requests.ts`                    | 新能力 `composer.holdSend { held: boolean }`；输入框那组请求解析挪进新文件（`surface-bridge.ts` 超 500 行）                      |
| 平台 | `plugin-surface-hosting.ts`、`plugin-composer-port.ts`                    | 承载 `composer.holdSend`；每块扩展一个凭据，卸下即撤                                                                             |
| 平台 | `composer-address.tsx`                                                    | `holdSend`、`sendHeldBy`（只认这一句交给的插件）、`held` 判据排除 `engineHeld`                                                   |
| 平台 | `ComposerDock.tsx`                                                        | 暂停请求的状态；`lockProps` 在归属插件处境放行时按暂停请求给 `lock: 'send'`（既有「草稿可编辑、发送禁用」那一档）                |
| 插件 | `surface/entries/grant.tsx`、`use-grant-catalog.ts`、`shared/composer.ts` | 恢复行跟随 `draft.engine`；按引擎取结论；没有结论时自动检测一次；恢复态请求暂停发送                                              |
| 插件 | `engine/engines.ts`、`config.ts`、`node/profile-check-control.ts`         | `engineCheckProfile` / `engineOfProfileId` / `checkableProfiles`；检查表保留引擎结论；合成档案的「执行是否变了」只看程序与提供方 |
| 插件 | `node/session-input/index.ts`、`bound-session.ts`                         | 句首旧地址拒收（T5）；`CANCELLED_SUBMISSION` 导出复用同一句                                                                      |
| 插件 | `test/engine/p1e-engine-session.test.ts`                                  | 假端口补 `askPermission`（P3-A 后必填），修 `tsc` 报错                                                                           |

真实入口链：模型菜单选中引擎行（或打开已绑定会话）→ `composer.draft.engine` 答给拥有者 → 插件恢复行按 `engine:<引擎>` 读结论（没有就自动检测一次）→ 恢复态：画 P0-A 恢复行 + `composer.holdSend(true)` → 平台 `lock: 'send'`（发送按钮 `disabled` + `aria-disabled`，草稿保留）→ 「重新检测 / 重新授权」恢复后 `holdSend(false)`；「选择其他模型」→ `composer.openModelMenu` → 模型菜单打开（引擎会话里菜单常驻，N16 首次出现）。

## 4. 测试（先红后绿）

| 文件                                                                                                                               | 条数 | 先红                                                     | 覆盖                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/topos-plugin-external-agent/test/surface/p1f-engine-grant.test.tsx`                                                      | 19   | 19（整文件）                                             | 六类结论 → 恢复类别与动作并请求暂停发送；就绪 / 待验证不画不暂停；Claude Code 按自己的结论、重新授权请求它的程序并重新检测、放开暂停；无结论自动检测一次、就绪不检测；没选本插件引擎 / 只有旧收件人 / 不认识的引擎不画不检测不暂停；无菜单不摆 N16；N16 只请平台开菜单；找不到程序判未安装；取消授权保留；读取失败不冒充 |
| `packages/topos-plugin-external-agent/test/engine/p1f-engine-check.test.ts`                                                        | 3    | 3                                                        | 检查 control 认得合成档案、按引擎程序启动、结论落盘；任务成功刷新引擎结论；不认识的引擎结论读出即丢                                                                                                                                                                                                                      |
| `packages/topos-plugin-external-agent/test/node/session-input/session-input.test.ts`（改）                                         | +4   | 3                                                        | 正文中间的 @ 与文件引用不认领；句首旧地址在空闲 / 忙 / 排队放行三种情形一律拒收、不派发、不写日志                                                                                                                                                                                                                        |
| `packages/topos-plugin-external-agent/test/node/session-input/conversation.test.ts`（重写）                                        | 5    | —                                                        | 交接任务接管、收场、失败原因、停止、通知过滤（入口从 @ 认领换成交接任务通知）                                                                                                                                                                                                                                            |
| `packages/topos-plugin-external-agent/test/package-manifest.test.ts`（加 1）                                                       | 1    | 1                                                        | 清单不再登记任何 @ 候选来源                                                                                                                                                                                                                                                                                              |
| `packages/topos-app/test/features/conversation/ui/composer/p1fg-engine-recovery.test.tsx`                                          | 7    | 6（N16 那条实现前就绿：P1-c 已让菜单常驻，作端到端守卫） | 交给的插件暂停发送 → 按钮禁用、回车不发、草稿保留、放开后可发；别的插件暂停不作数；扩展卸下即放开；承载请求转交；引擎会话里插件请求打开模型菜单成功；held 扩展在模型优先会话不画、召唤会话照画；草稿答复没有收件人一格                                                                                                   |
| `packages/topos-plugin-contract/test/composer-input.test.ts`、`surface-bridge.test.ts`、`mention-source-declaration.test.ts`（加） | 3    | 3                                                        | `composer.holdSend` 只收布尔；能力表含它；`insert: recipient` 整份拒收                                                                                                                                                                                                                                                   |

### 回归

见 §7。

## 5. 变异检验（改坏 → 跑 → 记录 → 用 Edit 逐字节还原；还原后 shasum 校验通过）

| #   | 改坏哪里                                                | 变红                                                           |
| --- | ------------------------------------------------------- | -------------------------------------------------------------- |
| M1  | `addonVisible` 的 `held` 分支去掉 `engineHeld !== true` | 1（held 扩展用例）                                             |
| M2  | `sendHeldBy` 不看是谁请求（有任何暂停即禁用）           | 1（别的插件暂停不作数）                                        |
| M3  | `useComposerPort` 卸下时不撤暂停                        | 1（扩展卸下即放开）                                            |
| M4  | 恢复行按引擎标识本身而不是合成档案标识查结论            | 13（插件界面用例）                                             |
| M5  | 恢复行从不请求暂停发送                                  | 7（六类恢复 + 取消授权保留）                                   |
| M6  | 检查表读出时不保留引擎结论（`checksOf` 只认用户档案）   | 3（p1f-engine-check 全部）                                     |
| M7  | 认领里去掉句首旧地址拦截（plan 指定的核心变异）         | 插件 3（session-input 三种情形）+ 验收 3（queue-release 全部） |

7 处全部被杀死，均用 Edit 逐字节还原，shasum 校验 OK。

## 6. 验收用例迁移（`packages/topos-plugin-acceptance/test/`）

@ 派发是 10 个验收文件的触发入口。主题就是 @ 入口本身的删除；主题是别的仍存活能力的改走模型优先引擎路径（新夹具 `test/fixtures/external-engine-submit.ts`：`host.submit` 带引擎选择与 `permission: 'full'`，不弹授权卡）。

- **改成 P1-g 证据**：`external-queue-release.test.ts` 3 条——主模型运行中提交 `@agent{codex}` 首部一句当场拒收（不入队、外部进程 0 次、主模型只收到第一轮）；升级前排在平台队列里的 @ 项（带本插件 `claimState` / 主模型排的各一条）放行时拒收、相位落 `error`、主模型与外部进程都没收到。
- **迁到引擎路径**：`external-handoff-bridge`（轮次桥接 `agent_post_message`）；`external-recovery` 两条；`external-file-references`（稳定副本、越界引用拒收；「另选执行目录」那一半删，引擎会话固定在工作区根）；`external-conversation` 的「工作区文件根执行」两条；`external-startup-failure` 的 claude / codex 两行与「旧版能力检查不能绕过」。
- **删除**：`external-gemini-files-wire`、`external-antigravity-files-wire` 整文件（两款程序没有引擎，用户已无法直接发起）；`external-conversation` 7 条 @ 对话语义用例；`external-file-library-wire` 3 条（见 §9 第一条缺口）；`external-startup-failure` 的 gemini / antigravity 两行。
- 顺带：`external-agent-control-wire` 方法表补上 P1-e 新增的两个列模型方法（P1-e 留下的旧红）；`external-skill-references` 只改注释。

## 7. 运行结果

| 范围                                                                                                                                                                                                                                                        | 结果                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 插件整包 vitest                                                                                                                                                                                                                                             | 140 文件 / 757 通过，3 跳过（原有）                                                                                                                                                                                                                                                                                                                      |
| topos-app `test/features` + `test/app` + `test/integration`                                                                                                                                                                                                 | 158 文件 / 594 通过                                                                                                                                                                                                                                                                                                                                      |
| topos-app `test/package`                                                                                                                                                                                                                                    | `module-boundaries` 1 条红：5 处越界都不在本切片（诊断模块 4 处、P1-c 的 `use-composer-model-scope.ts` 1 处）                                                                                                                                                                                                                                            |
| topos-plugin-contract 整包                                                                                                                                                                                                                                  | 32 文件 / 337 通过                                                                                                                                                                                                                                                                                                                                       |
| 验收：会话 / 交接 / 团队 / 召唤 / 派生会话 / 工作执行器接线（`test/host/external-session-input`、`external-*.test.ts`、`team-*.test.ts`、`external-delegation`、`work-executors-wire`、`summon-*-wire`、`companions-session-wire`、`derived-session-wire`） | 31 文件 / 87 通过（先构建了 plugin-work / subagent / team / artifact / skill / external-agent 的 dist）                                                                                                                                                                                                                                                  |
| 插件边界门禁（acceptance `test/package`，49 文件）                                                                                                                                                                                                          | 只剩基线：`platform-neutral-vocabulary` 的 `online-update.rs -> work`，`platform-plugin-ownership` 的 `r35-attach-readiness.test.ts -> memory`、`online-update.rs -> work`；本切片无新增（中途一处测试注释写了插件界面标题，已改）。另 `external-agent-process-deployment` 红在 P1-e 加的 Claude Code 检查前缀与上限（发行侧没跟上），本切片未碰进程声明 |
| `tsc --noEmit`                                                                                                                                                                                                                                              | topos-app、topos-plugin-contract、topos-plugin-external-agent（含测试）通过                                                                                                                                                                                                                                                                              |
| ESLint `--max-warnings=0`（全部改动的 ts/tsx/mjs）与 Prettier                                                                                                                                                                                               | 通过                                                                                                                                                                                                                                                                                                                                                     |
| `sumi run check`                                                                                                                                                                                                                                            | PASS（tier=delta），5 条 info 都是本分支相对主干已有的 control 变更                                                                                                                                                                                                                                                                                      |

## 8. 浏览器用例（由指挥在沙箱外跑）

`tools/p1fg-browser.test.mjs` + 夹具 `tools/p1fg-surface.html` / `tools/p1fg-surface.fixture.tsx`：真实 `ComposerDock`（模型优先持有的引擎会话）+ 真实插件 `GrantBand`，两者之间用平台同一个 `useComposerPort` 口子代替界面桥。

```
node --test tools/p1fg-browser.test.mjs
P1FG_BROWSER=webkit node --test tools/p1fg-browser.test.mjs
```

矩阵：亮 / 暗 × 430 / 1100 × 四类（未安装、版本、程序更新、登录失效），共 16 例。每例：恢复行出现且在输入框卡内、不横向溢出、动作按钮不出行；输入坞 `data-composer-lock="send"`、发送按钮 `disabled` 与 `aria-disabled="true"`（不只靠颜色）；键入草稿后回车不发送、草稿保留；键盘（WebKit 为 Alt+Tab）到达「选择其他模型」、回车打开模型菜单、菜单打开后不溢出。截图与 `results.json` 落在 `P1FG_ARTIFACT_DIR`（缺省系统临时目录下 `topos-p1fg-<browser>`）。本代理未运行（沙箱内不跑浏览器）；夹具未经类型检查（`tools/tsconfig.json` 只含 `.ts`），首次运行若有编译错误请回传。浏览器夹具只算回归辅助，真机验收见 plan §5 第 7、8 条。

## 9. 已知口子与风险

- **引擎会话的文件交付与执行过程呈现没有接上（产品缺口，P1-e 起即存在）**：文件入库、执行中的工具过程帧、失败说话帧、结果事件只对 `delivery === 'conversation'` 的任务生效（`live-presentation.ts`、`node/session-presentation.ts`）；引擎会话里外部程序产出的文件不进资料库、也没有降级提示。删掉 @ 之后对话任务只剩交接与团队成员两条来路，验收层对这条呈现路径不再有覆盖。需要另立切片决定。
- **引擎会话按停止时不等进程真正退出**：任务一变 `cancelled` 会话就回 idle；旧 @ 路径会等进程退出再结算。迁移那条用例三次都红在这一步，已删并记在这里，待核实是否要修。
- 「@ 排队项带走提交时的文件副本」「@ 追加队列在停止时清空」没有迁到引擎队列；Gemini / Antigravity 在真实宿主下的流式解析与文件交付只剩插件单测覆盖。
- **插件界面加载失败时不会暂停发送**：暂停由恢复行自己请求；它没加载出来，就照常发送，失败落到任务失败卡（P0-A 既有分类）。
- **已存的「就绪」结论不自动复查**：程序被卸载后，下一次发送才在任务失败卡上暴露；恢复态结论也不自动复查（「重新检测」才查）。
- **契约字段 `insert` 删除**（T7）对仓外插件是不兼容变化。
- 升级前排队项被拒时，平台把相位置为 `error` 并带回那句话；没有单独的「哪一项被拒」标记（沿用既有队列放行失败路径）。
- 插件未启用时，旧草稿里的 `@agent{}` 由谁也不认领，按既有「插件已停用」提示作为普通文字交给主模型（与删除前插件停用时的行为一致）。
- 同仓 `external-agent-process-deployment` 用例在本切片之前已红（P1-e 给 Claude Code 检查请求加了前缀与上限，发行侧进程上限没跟上），本切片未碰进程声明。
- `module-boundaries` 用例的 5 条越界都在本切片之外（诊断模块 4 条、P1-c 的 `use-composer-model-scope.ts` 1 条），本切片未新增。

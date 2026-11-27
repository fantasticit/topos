# S6 实施回执

日期：2026-11-26。范围：不依赖 S1a 的公开契约、插件数据层、后台消费与 Vitest；界面未改版，未提交或推送，未改锁文件。依据 design.md「spec 待裁决的裁决」，通用终态接口由 S6 实现，C10 方法名以 S6 spec 为准，来源字段兼容 S4 spec §5。

## 已实施能力及真实接线

### 通用运行终态

- `packages/topos-plugin-node-api/src/input-outcome.ts`：保留原 seen/settled/text/attachments，增补可选 status、runId、settledAt、interruptedBy。status 保留运行时原值，不把所有非成功合并；旧日志无时间不编时间。
- `packages/topos-host/src/input-terminals.ts`：读取当前用户显式工作区的持久日志，以每会话 seq 游标分页。支持首次取当前边界、重启后续读、追加后的续读、中止与工作区不匹配拒绝；日志缩短报错，不静默跳过。
- `createPluginAgentAccess` 已提供 readTerminals；control 与后台上下文沿既有平台构造取得同一端口，不新建插件专属平台 RPC。
- 协议次版本由 2.2 增补为 2.3，主版本不变；汇聚时与 S9 的次版本增补合并。CLI 当前没有同形 PluginAgentAccess 桥，本次未虚构 CLI 能力；消费者必须处理可选端口缺席。

公共类型导入路径：`@topos/plugin-node-api`，包括 PlatformInputOutcome、PlatformTerminalCursor、PlatformRunTerminal、PlatformTerminalQuery、PlatformTerminalPage。实际调用走 `context.agent`：

```ts
agent.readInputOutcome(workspaceId, sessionId, inputId): Promise<PlatformInputOutcome>
agent.readTerminals?({ workspaceId, cursor?, limit?, from?, signal? }): Promise<PlatformTerminalPage>
```

`from` 为 start/latest；latest 只返回边界，不发历史结果。limit 默认 100、范围 1–1000。cursor 为 `{version:1,workspaceId,positions:Record<sessionId,seq>}`；page 为 `{terminals,cursor,hasMore}`。消费者仅在整页处理并持久化成功后保存 cursor；读取本身不替消费者确认。terminal 含 workspaceId/sessionId/seq/runId/status，以及可选 inputId/settledAt/interruptedBy，不含正文或附件。

### C10 定义引用端

- 四个 controls 已进入所属插件 manifest 与 plugin.ts 注册；add 标记 peer-only。来源插件为可选依赖，无新增静态 workspace 依赖。
- 引用在 `scope.paths.dataDir('teams')/definition-references/<definitionId>.json` 独立原子保存；定义保存/删除与引用变更共用互斥，支持 expectedRevision、幂等 add/remove、取消、冲突与删除重建清理。普通档案保存不会丢引用。
- 目标限可编辑、自建、内置 runtime，排除同名团队遮蔽的档案；不扩大模型、工具或文件权限。外部 runtime 继续走原接管结果，不因残留引用读取来源。
- 新增每代、按用户持有平台 peer 的后台服务。真实 `teamSummonProvider.resolve` 调用固定来源解析器，再将正文交既有 persona/system-prompt 封存链；不另拼未记录的模型请求。来源缺席、摘要不符、内容超限会阻止该引用被静默应用。

公开类型导入路径：`@topos/plugin-team/definition-reference`，导出 DefinitionSkillReference、DefinitionReferences、PublishedDefinitionSkillReference、ResolvedDefinitionSkill。S4 纯 peer 调用无需添加静态包依赖：

```ts
peers.call('@topos/plugin-team', 'team.references.targets', { workspaceId });
// → {targets:[{definitionId,displayName,writable,revision}]}
peers.call('@topos/plugin-team', 'team.references.read', { workspaceId, definitionId });
// → DefinitionReferences
peers.call('@topos/plugin-team', 'team.references.add', {
  workspaceId,
  definitionId,
  expectedRevision,
  reference,
});
// → {changed,document:DefinitionReferences}
peers.call('@topos/plugin-team', 'team.references.remove', {
  workspaceId,
  definitionId,
  expectedRevision,
  referenceId,
});
// → {changed,document:DefinitionReferences}
```

reference 接受 S6 的规范来源字段，也接受 S4 的公开形状 `{version:1,kind:'skill',providerId,sourceId,entryId,digest,displayName,declaredVersion?}`。后者规范化为当前用户来源，声明版本存入内容 version（不存在为 null），不会把协议版本 1 当内容版本。referenceId 由 owner 计算，addedAt 取 owner 时钟。重复同内容返回 changed=false；真实变更必须匹配 expectedRevision，同身份新摘要不隐式升级。

S6 消费 S4 的最小适配点位于 `src/node/definition-reference-runtime.ts`：调用 `skill.reference.resolve({sourceId,entryId,digest})`，当前期望 `{body:string,digest:string}`。这是消费约定与受控 peer 已验证，**不是 S4 真实解析器已经合入的声明**。S4 若以 revision 字段返回摘要，需要在双方汇聚时对齐该适配点，不另造来源能力。

### C19 渠道摘要

- 新增 `connector.summary.list/save/remove` 并接到真实渠道后台实例，策略保存、公开终态读取、outbox 入队、适配器发送与来源回执已用受控适配器贯通。
- 策略默认关闭，显式选择工作区及已存在的绑定目标；启用检查发送授权、适配器、凭据和健康状态。首次启用取 latest 边界，不重发历史；停用/删除注销未发队列，发送前重新校验策略。
- 摘要只取结构化状态及可用的真实结束时间；取消/中断不冒充完成/失败，不取正文、任务标题、附件、路径或原始错误。来源元数据白名单与 outbox 同次持久化，稳定投递身份按用户/策略/工作区/会话/input（缺省 run）去重。
- outbox 成功而游标写失败时可安全重放；sending 崩溃恢复为 uncertain，不自动重发。目标不可用、终态读取失败等留 issue 并保留游标，其余策略可以继续。accepted 只表示适配器接受，不表示已读。
- 保留旧 delivery.register/cancel 的正文投递，不静默迁移。新摘要使用通用工作区终态流，因此没有再增加 spec 中为旧端口准备的独立 summary.register/cancel 观察表，也无需修改自动化 dispatch；自动化真实运行日志由同一公开流覆盖，避免两套输入来源。
- `engine-receive.ts`、`pending-results.ts` 是从原大文件抽出的原有收件/正文投递职责，原因是加入接线后触及 max-lines；既有相关用例继续验证，无守卫或复杂度豁免放宽。

渠道界面阶段经现有插件 control 桥调用：

```ts
connector.summary.list({});
// → {policies:SummaryPolicy[],available:boolean}
connector.summary.save({ id, expectedRevision, workspaceId, bindingId, enabled, events });
// → SummaryPolicy
connector.summary.remove({ id, expectedRevision });
// → {removed:boolean}
```

events 为 completed/failed 的数组；content 固定 status-only，revision、时刻和 cursor 由后端维护，不能由客户端覆盖。available 只表达宿主是否提供可恢复读取，不等于渠道已连接；连接事实仍读已有渠道目录。策略文档为当前用户 `userDataDocKey(...,'connectors','summary-policies.json')` 下版本化 JSON；策略携带自己的 cursor 与可选 issue。凭据仍走旧凭据链。内部实现可从所属包 `src/summary-policy.ts` 导入 createSummaryService，跨片不应深引该内部模块。

## 验证证据

先运行已授权 boundary confirm；命令和编辑钩子的会话标识不一致导致源码写入被拒，核对 Sumi session-env/contextSession 后以显式线程与 change 参数关联同一边界，随后放行；未修改钩子。boundary 命令产生的重复 design.md 内容已还原，本片不改公共裁决文档。

Red：输入结果投影新增终态断言时 3 条失败；引用端、摘要端在新增模块缺席时用例收集失败。随后完成 Green 与真实入口接线；引用并发行为的区分力另由下述变异确认，不把收集失败当作行为验证。

| 命令                                                                                                                                                                                                                                                                                                                                                        | 结果                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `pnpm --filter @topos/plugin-node-api exec vitest run test/input-outcome.test.ts`                                                                                                                                                                                                                                                                           | 3 通过                                                                                          |
| `pnpm --filter @topos/host exec vitest run test/input-terminals.test.ts test/plugin-agent-access.test.ts -t '分页\|提交时\|会话、待处理'`                                                                                                                                                                                                                   | 3 通过；1 条不匹配筛选未运行                                                                    |
| `pnpm --filter @topos/core exec vitest run test/protocol/version.test.ts test/protocol/increments.test.ts`                                                                                                                                                                                                                                                  | 29 通过                                                                                         |
| `pnpm --filter @topos/plugin-team exec vitest run test/node/definition-reference-control.test.ts test/node/definition-reference-runtime.test.ts test/node/agent-control.test.ts test/agent-control.test.ts test/node/summon-catalog.test.ts test/plugin-entry.test.ts`                                                                                      | 31 通过                                                                                         |
| `pnpm --filter @topos/plugin-assistant-channels exec vitest run test/summary-policy.test.ts test/channel-runtime.test.ts test/engine.test.ts test/delivery-control.test.ts test/plugin-entry.test.ts`                                                                                                                                                       | 33 通过                                                                                         |
| `pnpm --filter @topos/plugin-acceptance exec vitest run test/package/platform-plugin-ownership.test.ts test/package/platform-neutral-vocabulary.test.ts test/package/plugin-no-platform-layout.test.ts test/package/plugin-cross-package-boundary.test.ts test/package/bundled-manifest-contract.test.ts test/package/platform-test-tree-isolation.test.ts` | 58 通过；仅本次公共接口/清单相关守卫                                                            |
| `pnpm --filter <包名> typecheck` 与 `pnpm --filter <包名> lint`                                                                                                                                                                                                                                                                                             | core、host、plugin-node-api、plugin-team、plugin-assistant-channels 五包均退出 0                |
| `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`                                                                                                                                                                                                                                                                                               | delta 通过，代码检查回执 `r20261126154939523-bd3649`；仅两条 manifest control 变更 info，无失败 |
| `git diff --check`                                                                                                                                                                                                                                                                                                                                          | 退出 0                                                                                          |

缺工作区产物时按依赖构建了 core、plugin-contract、plugin-node-api、plugin-work、plugin-runtime、doctor、experts、model-catalog；均成功，未运行全仓构建或测试。宿主原先 withHost 夹具因沙箱不允许监听端口而失败；新游标测试改用真实本地工作区/日志及窄 host 端口，未跳过游标行为。旧 withHost 结果用例的新增字段预期已更新，但该整机启动路径本机未重验，不声称全宿主启动已通过。

### 变异检验

- 文件：`packages/topos-plugin-team/src/node/definition-reference-control.ts`。
- 变异：将 `params.expectedRevision !== document.revision` 临时替换为 false。
- 命令：`pnpm --filter @topos/plugin-team exec vitest run test/node/definition-reference-control.test.ts`。
- 结果：当时文件共 3 条用例，1 失败、2 通过；并发两次写均成功被断言识别。之后新增来源形状用例，最终该文件 4 条全部通过。
- finally 逐字节还原并复核 SHA-256：`7b32c570c9edc65cad72727ba463d5de6c84df3928bef5aebad7df97db0d6505`。

## 阶段 A 交接（后续状态见阶段 B）

- 阶段 A 留待 S1a 的场景 48/49、58/100、59、141 已在阶段 B 接入，完成范围、偏离与未验收项见下文。现有自动化调度和日历数据机制不重写；未修改 S9 诊断子树。
- S4 来源解析器尚未合入：固定主正文的消费接缝已实现并用受控 peer 验证；真实 S4↔S6、会话事实封存的完整联调，以及固定快照支持文件的运行期按需读取仍未验收。127–128 不能据本回执宣称整体 Wire 完成。
- 未新增定义世代；应用外手工替换同 id 档案的身份识别不在保证内。正常应用内删除重建已清理引用。跨文件定义保存/删除也不是整体事务，失败需重读真实状态。
- 终态读取仍按日志扫描，分页约束返回量，不承诺大规模日志下恒定代价；日志清理造成 cursor 超前会拒绝，需要显式停用并重新启用策略取得新边界，不自动跳过事实。
- 未做第三方真实授权/投递，也未做亮暗、窄窗、减少透明/动态、焦点与原生材质真机验收。后续按既有图稿和 S1a 原语验证；当前没有其他需要改变产品边界的新裁决。

## 阶段 B：界面贡献与真实入口

日期：2026-11-26。开工已执行指定 `boundary confirm design.md`，读取 S1a 接口与 token 映射；本阶段不提交、不推送、不改锁文件或依赖。使用 impeccable、sumi-develop、React 实践、systematic-debugging 与 verification-before-completion 技能。下表表示代码接线范围，不表示真机视觉验收已完成。

| 场景 | 实现与真实调用者                                                                                                                                                                      | 相对 v6 图稿的裁决与能力限制                                                                                                                                                                                                                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 48   | `topos-plugin-automation/src/surface/ui/AutomationPane.tsx`，由既有 route/standalone 挂载；集合搜索、列表详情、运行一次、编辑、启停、删除和历史记录继续调用真实端口。                 | 不复制两条样本任务。真实 prompt 经 `data/automation-commands.ts` 投影进入详情；旧回执缺席不补造。保留模板、完整运行权限及锁屏运行偏好。运行记录没有公开会话定位字段（`src/types.ts` 的 AutomationRunRecord），因此不摆无法兑现的“查看任务”。 |
| 49   | 新 `AutomationEditorDialog.tsx`，由 AutomationPane 的真实 editing 状态挂载，复用既有任务转换、校验、工作区/模型/技能选择与调度字段。                                                  | 不摆没有独立能力的脚本选项；保留 IANA 时区、宽限窗、有效区间、权限、联网读取与正文投递配置。公共 EditorDialog 等待真实保存 Promise，失败留草稿。                                                                                             |
| 58   | `topos-plugin-team/src/surface/OwnerSummonCatalog.tsx`，由 standalone → CollaborationPane 的目录插槽调用；集合壳、两列卡片、配置和开始任务。                                          | 真实目录为空时显示空态，不造默认人物或样本角色。既有协作小组和运行环境页签继续可达；只读条目的配置打开详情。                                                                                                                                 |
| 100  | `topos-plugin-team/src/surface/AgentEditor.tsx`，从新建/配置入口进入；公共对话框、名称/职责/工作指令、工具权限和真实运行配置。已有内置角色同时挂载 DefinitionReferenceSettings。      | 内置运行时显示继承工作区模型，不保存虚假的独立默认模型覆盖。保留已有头像、命令行运行环境、目录、权限和能力字段；表单单列，不折叠。                                                                                                           |
| 59   | `topos-plugin-calendar/src/surface/ui/CalendarPage.tsx`，继续由真实 surface 挂载；月历/事项列表、日期导航、日历控制面读写；CalendarEditor 接公共对话框。                              | 使用真实当前月份及本机事项；保留日视图、提醒、状态筛选和同步配置入口。未连接服务时禁止新建，不构造图稿里的日期事项或外部同步成功状态。                                                                                                       |
| 141  | `topos-plugin-assistant-channels/src/surface/ui/ChannelSettings.tsx`，由既有 standalone/embedded 挂载；manifest 的 assistants surface 改为设置 pane，分组 work-mode、标题“消息渠道”。 | 从已安装提供方目录、真实连接和会话生成配置项；没有提供方明确未连接。摘要策略按工作区、接收会话和完成/失败事件配置，支持停用、删除、版本冲突后的取消与刷新，不假装一个全局开关可以代表全部策略。平台 channels 占位的最终移除由 S1b 汇聚完成。 |

### S1a 原语与最小适配

- 复用 `@topos/ui/v6.js` 的 CollectionShell、ActionButton、EditorDialog、DangerConfirmation、TextField、TextAreaField、SearchField、SelectField、ChoiceStrip、SettingsGroup、SettingsRow，以及既有 Switch/Checkbox。页面留白、文字、背景、边框、焦点使用既有主题 token；未新增字面颜色或动画。
- 自动化桌面主从分栏位于本片 `automation-v6.module.css`。集合壳现有 detail 模式会在全部宽度隐藏列表，不能表达图稿桌面并列，因此仅在本片扩展内容布局；按内容容器宽度降为列表/详情，返回恢复原列表项焦点与搜索。未修改 S1a 公共接口。
- 自动化正文保留公开 MentionTextArea，详情用公开 mentionPlainText 展示引用。S1a 普通文本域尚不支持引用芯片，直接替换会显示内部语法；本片只适配已有引用编辑器，不复制解析规则。公共对话框拥有唯一滚动区，取消复用字段组的旧侧栏高度上限。
- 插件严格走 manifest/settings surface，不导入应用同包的 defineSettingsPages；遵守 S1 spec 的注册边界。实际导航键按公开规则为 `plugin:@topos/plugin-assistant-channels:assistants`。S1b 需移除 `PENDING_SETTINGS_PAGES` 的 channels 汇聚前占位，避免两项同名设置；本片未改其他切片的平台组合文件。

### 新增或调整的界面接口

- `packages/topos-plugin-assistant-channels/src/surface/model/summary-port.ts`：`SummaryPort.load(): Promise<{policies: SummaryPolicyView[]; available: boolean}>`、`save(draft: SummaryDraft): Promise<unknown>`、`remove(id: string, expectedRevision: number): Promise<unknown>`；从 ConnectorPort 的可选 summaries 暴露，`surface-service.ts` 接入既有三个 summary controls，无新增 RPC。
- `packages/topos-plugin-team/src/surface/model.ts`：可选 `readReferences(workspaceId, definitionId): Promise<DefinitionReferences>`、`removeReference(workspaceId, definitionId, referenceId, expectedRevision): Promise<DefinitionReferences>`；service.ts 调用阶段 A 已注册的公开 controls；真实智能体编辑器消费。不新增依赖。
- `packages/topos-plugin-automation/src/surface/model/automation-view.ts`：AutomationTaskView 增加可选 prompt，仅从真实列表回执提取，不改变存储格式。
- `packages/topos-plugin-calendar/src/surface/ui/CalendarEditor.tsx`：onSave 从 void 调整为 `Promise<void>`；唯一产品调用方 CalendarPage 已接线，保存失败由公共对话框保留表单，成功才关闭。

### 验证结果

以下为本阶段受影响验证，分批合计 24 个文件、48 条用例通过；新增 13 条行为用例，不断言文案或颜色。没有运行全仓测试。日历页面用例隔离不属于其控制面判据的日期网格，仍从真实页面进入表单和控制面；网格本身没有据此宣称已验收。

```sh
pnpm --filter @topos/plugin-automation exec vitest run test/surface/data/automation-commands.test.ts test/surface/ui/automation-editor-dialog.test.tsx test/surface/ui/automation-pane.test.tsx test/surface/standalone-cancellation.test.tsx test/package/surface-boundary.test.ts test/package/standalone-surface.test.ts --no-file-parallelism --maxWorkers=1 --minWorkers=1
# 6 文件，10 条通过
pnpm --filter @topos/plugin-team exec vitest run test/surface/agent-editor.test.tsx test/surface/definition-reference-settings.test.tsx test/surface/standalone-cancellation.test.tsx test/node/definition-reference-runtime.test.ts test/node/definition-reference-control.test.ts test/package/standalone-surface.test.ts test/package/surface-browser-safe.test.ts
# 7 文件，11 条通过
pnpm --filter @topos/plugin-calendar exec vitest run test/surface/ui/calendar-page.test.tsx test/surface/ui/calendar-editor.test.tsx test/node/control.test.ts test/package/boundaries.test.ts
# 前轮 5 条通过；新增断连用例后，高负载复验的界面用例超时，控制/边界的 3 条保持通过。界面最终分别执行以下两条命令。
pnpm --filter @topos/plugin-calendar exec vitest run test/surface/ui/calendar-page.test.tsx --no-file-parallelism --maxWorkers=1 --minWorkers=1
# 1 文件，2 条通过
pnpm --filter @topos/plugin-calendar exec vitest run test/surface/ui/calendar-editor.test.tsx --no-file-parallelism --maxWorkers=1 --minWorkers=1 --testTimeout=30000
# 1 文件，1 条通过；日历分批合计 4 文件、6 条通过。
pnpm --filter @topos/plugin-assistant-channels exec vitest run test/surface/ui/channel-summary-settings.test.tsx test/surface/surface-service.test.ts test/package/standalone-surface.test.ts test/package/surface-browser-safe.test.ts test/summary-policy.test.ts test/channel-runtime.test.ts test/plugin-entry.test.ts
# 7 文件，21 条通过
```

- 四包分别执行 `pnpm --filter @topos/plugin-<automation|team|calendar|assistant-channels> lint` 与 `typecheck`，均退出 0；依赖产物缺席时只补建 plugin-ui-api 和 ui。
- 首轮误用 `pnpm test --` 曾额外执行消息渠道包内的 68 条既有用例；之后均用 `exec vitest run <文件...>` 精确选择，没有执行其他无关包或全仓测试。
- TDD：摘要交互新增用例先因缺少组件报红，之后实现真实控制面适配与界面；重试测试暴露 antd 按钮异步退出 loading 的窗口，改为轮询可执行操作，不使用墙钟等待。补充的自动化表单切换用例捕获了间隔分支的旧控件引用，频率、星期与间隔单位改用 S1a ChoiceStrip 后转绿。行为用例覆盖失败保留、精确工作区/版本、不可用禁止运行、页面入口保存和模型继承。
- 日历补充编辑中连接缺席的回归：旧保存路径会返回成功并关闭表单；现在必须 reject，保留输入。锁屏运行偏好保留提交互斥，并补充失败反馈与已确认值不变的用例。
- 验证后段出现主机执行耗时显著增长：同一自动化组收集耗时 105 秒、日历编辑器收集耗时 52 秒，原先约 455 毫秒的编辑器用例多次触及默认整用例 5 秒预算。改为单工作线程、隔离页面测试无关的网格后，页面 2 条在原阈值内通过；编辑器最后仅在命令行给予整用例 30 秒预算，结果 1 条通过（用例 4.95 秒）。没有更改仓库超时配置、行为断言、waitFor 的 5 秒上限或跳过测试；本项需在正常负载下复验默认预算。
- 阶段 B 变异：将 AutomationPane 的运行禁用判断 `port.service.state !== 'running' ||` 临时改为 `false ||`，运行 `test/surface/ui/automation-pane.test.tsx`，结果 1 失败、1 通过。finally 逐字节还原，SHA-256 为 `52e6e6a6b87f47cdab7ad2038e0f7ffc19445804b205686b40cbbe8c8c2a1afb`；还原后相关用例全部通过。后续增加调度选择与引用编辑的表单用例，自动化合计 9 条通过，未再修改该禁用判断。
- `git diff --check` 通过。`node ./node_modules/@fantasticit/sumi/dist/bin.js run check` 的 delta 已通过（包括 `r20261127002612349-649450`、`r20261127003214845-c427ee`、`r20261127003522672-5a6be2`、`r20261127003807648-af0dce`）。其中一次运行遇到回执文件正在更新，按提示废弃旧结果后重跑；最后定稿复验的结果随会话汇报交付。
- 已用看图能力核对 48、49、58、59、100、141 全部 12 张亮暗原稿，并沿原型与真实源码确认字段。实际组件的静态预览在 `/tmp/s6-preview` 经 Vite 打包成功（不是产品构建与视觉验收）；预览端口绑定返回 EPERM，Ego Lite 进程启动也被沙箱阻止，未获得实际页面截图。已关闭临时浏览器任务空间。

### 未完成与真机验证

1. S1b：用已声明的消息渠道设置 pane 完成平台导航汇聚，移除 channels 占位；这是 S1 spec 明确分配的组合职责，无需本片另造注册机制。
2. S4：当前技能插件未实现 `skill.reference.resolve`；本片已有公开读取/移除与运行消费接缝，但真实来源解析、支持文件按需读取及会话事实封存的跨片端到端联调继续待汇聚，未冒充完整 Wire 验收。
3. 48 的运行跳转：当前公开记录没有会话定位字段，本轮不推导或猜测目标。若必须提供“查看任务”，推荐由调度 owner 增补真实会话引用后再消费。
4. 真机：六场景的亮暗对照、窄窗（含侧栏占宽）、长表单滚动与焦点、减少透明/动态、插件停用后导航回退、背景连续性与原生材质仍需桌面实测。本次类型、行为测试与静态打包不能代替这些验收。
5. 没有真实外部授权或消息投递验收；未连接状态与本地策略保存不代表外部服务已可用。没有新增产品边界裁决请求。

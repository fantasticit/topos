# S3 模型实施回执

第二阶段 B 的结果见文末；下方第二阶段 A 为当时的能力层记录，其界面留项由 B 节更新。

## 第二阶段 A

2026-11-26。仅宿主能力、数据契约和相关测试；没有修改界面、依赖、lockfile、守卫、core 事件协议或其他切片的实现，没有提交或推送。依据 `design.md` 末尾裁决实施，S1a 尚未消费。

## 能力完成范围

- **C02 已接实际提交**：用户模型组 CRUD、revision 冲突、order / rotate / 平滑 weighted、默认按会话固定、显式按输入重选、无副作用预览、成员缺失/禁用/认证/兼容性判定。准入采用决定先持久化，再进入既有提交链；插件认领先于模型解析。排队、工具循环不重选；不自动跨来源重发。组参数及非秘密档案快照随队列、driver 传递；认证目的地或凭据变化拒绝执行。隐藏仅影响显示，不撤销执行引用。删除组保留既有采用记录，新输入拒绝引用已删除组。
- **C02a 已接控制 RPC**：用户来源排序、模型可见性、分组偏好；来源身份按连接区分，配置存在与连通性分开。Topos v1 JSON / 自包含链接的限界解析、无秘密导出、宿主内存草稿、十分钟过期、显式凭据确认、子集选择、重复项复用、同名异内容改名、目标变化拒绝、一次系统配置事务、确认幂等、取消及失败重试。新增删除影响预览/确认，将本用户模型组纳入影响，配置变动后要求重新确认；删除后保留缺失组成员和历史。
- **本机静态扫描**：只读可信主目录和环境指定根中的普通文件，限 4 MiB，拒绝文件/配置根符号链接及文件身份竞态，不启动 CLI/helper、不联网。OpenCode JSON 的显式兼容路由进入同一导入草稿和确认事务，确认前核对原配置及认证文件摘要。Claude Code JSON 提取静态 ANTHROPIC 地址、凭据存在性与模型配置，但原生 messages 协议显示 `unsupported-protocol`，不伪装成兼容渠道。无 TOML/JSONC 声明解析器，Codex TOML / OpenCode JSONC 显示 `unsupported-format`；动态凭据保持待补信息。
- **C03 部分完成**：用途从真实 manifest 槽投影，绑定仍委托既有 `setPluginModel` 的 owner / requirements 校验，不提供插件跟随主模型或模型组。宿主标题用途明确 `unprovided`，默认不启用、不保存假绑定。标题生成调用、手动命名竞争、取消与调用事实尚未实施，原因见末节。
- **C22 宿主部分完成**：固定真实未连接能力状态，不插入虚构渠道、模型、配额或授权动作；普通来源保持独立。

全部 25 个视觉场景留到界面阶段验收：**9、10、14–23、90、91、103–105、114、115、119、120、135–138**。本回执不将宿主 RPC 通过等同于这些场景完成。

## 存储、迁移与恢复界限

- 渠道、档案、秘密、默认、现有 bindings 保留本机共享 `config.json`，经既有 `mutateSystemConfig` 原子读改写；不改变用户/工作区归属。
- 新文档为 `userDocKey(userId, 'model-settings.json')` 和 `userDocKey(userId, 'model-group-state.json')`，均 JSON version 1。不存在时为空配置；未来版本或损坏数据报错并保留原字节。没有迁移已有模型、秘密或插件口袋。
- 组状态保存按用户/工作区/会话/输入索引的采用结果、策略游标、分值、组 revision、非秘密档案、来源身份、采用时间及候选原因。认证摘要只保留宿主内部，公开队列仍使用既有白名单 DTO。
- 已验证重启后的已落用户事件不双发；接受后、派发前中断不自动发请求，显式同 inputId 恢复使用原决定。既有队列正文没有新增跨进程持久化，本片不宣称自动恢复整个队列或供应商请求恰好执行一次；客户端显式恢复必须保留 inputId。对已被供应商接收但未完整落结果的请求，不自动换来源或重发。
- 导入秘密草稿不持久化，按宿主实例隔离；取消/逻辑过期/实例丢弃后不可确认。宿主关闭后操作拒绝并清草稿；过期项在后续访问清理。成功后只留无秘密幂等回执。底层后端无 `runExclusive` 时只承诺进程内串行及既有单写者边界。

## 公共导出与接线

公开导入路径 **`@topos/host`**（`packages/topos-host/src/index.ts`）：

```ts
modelSourceSnapshot(doc: ModelProfileDoc, profileId: string):
  { readonly sourceKey: string; readonly sourceTitle: string } | null;
listModelSources(doc: ModelProfileDoc, order?: readonly string[]): 来源摘要数组;
readModelSettings(docs: DocStore, userId: string): Promise<ModelSettings>;
previewModelGroup(docs: DocStore, userId: string, groupId: string,
  doc: ModelProfileDoc): Promise<ModelGroupPick>;
// 同时导出 ModelGroup、ModelSettings、AcceptedModelSelection 和 MANAGED_SOURCE_STATUS。
```

以上为说明性签名；数组返回的完整类型由 TypeScript 推断。`modelSourceSnapshot` 供 S9 捕获当次事实，不允许反填旧运行。`AcceptedModelSelection.source` 已在准入时捕获；S9 接线时应优先消费它，避免排队期间改名改变来源快照。`run.model` 及 AgentConfig 的扩展仍由 S9 单一拥有，本片没有另立事件格式。

既有公开 `ToposHost.requireModel(profileId?, selection?: AcceptedModelSelection)` 支持组快照；既有 `submit` 保留原九项参数，在末尾增加可选 `modelGroupId?: string`（第十项）。内部 `QueuedInput`、`RunSubmit` 增加 `selectedModel?`；仅 `QueuedInput` 增加 `modelGroupId?`。控制面不接收客户端构造的采用快照或认证摘要。

控制 RPC 沿既有 `MODEL_METHODS → control.ts` 注册链接通，未改共享注册文件：

| 方法                                          | 参数及返回                                                                                                                                                                                 |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `model.presentation.get` / `model.group.list` | `{}` → `ModelSettings`，含 revision                                                                                                                                                        |
| `model.presentation.update`                   | `{expectedRevision, sourceOrder?, hiddenProfileIds?, grouping?}` → 新设置                                                                                                                  |
| `model.group.upsert`                          | `{expectedRevision, group:{id?,name,strategy,reselection?,members,thinkingValue?}}` → 保存的组；新增 id 由宿主分配                                                                         |
| `model.group.remove`                          | `{expectedRevision,groupId}` → `{id}`；只删配置                                                                                                                                            |
| `model.group.preview`                         | `{groupId}` → `{outcome,profileId,scores,trace}`；不推进                                                                                                                                   |
| `session.submit`                              | 保留旧参数；新增 `inputId?`、`modelSelection?: {kind:'profile',profileId,thinkingValue?} \| {kind:'group',groupId}`；组必须有 inputId，不与旧模型参数混传                                  |
| `model.sources`                               | `{}` → `{sources}`，按覆盖顺序排序，新增来源追加，无秘密                                                                                                                                   |
| `model.managed.status`                        | `{}` → `{status:'not-connected',reason:'service-unavailable',quota:null,models:[],canAuthorize:false,canShare:false}`                                                                      |
| `model.exchange.preview`                      | `{kind:'file'\|'link',content}` → `{draftId,expiresAt,defaultRequired,items}`；脱敏条目含来源、模型、凭据存在性、create/skip/needs-input 和问题码                                          |
| `model.exchange.confirm`                      | `{draftId,includeCredentials?,defaultProfileRef?,selectedChannelRefs?,selectedProfileRefs?,channelNames?,profileNames?}` → `{channelIds,profileIds,currentId}`；命名字典按预览条目身份索引 |
| `model.exchange.cancel`                       | `{draftId}` → `{cancelled}`；保存中拒绝取消                                                                                                                                                |
| `model.exchange.export`                       | `{kind:'file'\|'link',channelIds?,profileIds?,includeProfiles?,includeParameters?}` → `{content}` 或 `{link}`；仅生成内容，不虚报文件写成或剪贴板成功                                      |
| `model.local-import.scan`                     | `{}` → 各来源状态及脱敏草稿；路径只来自 `host.process.homedir` 与宿主 env，忽略渲染端路径输入                                                                                              |
| `model.auxiliary.list`                        | `{}` → `{purposes}`；宿主标题未提供，其余来自真实贡献                                                                                                                                      |
| `model.auxiliary.set`                         | `{pluginId,key,profileId?}` → 列表；委托既有 owner 校验，省略模型为取消绑定；标题键拒绝保存                                                                                                |
| `model.removal.preview`                       | `{kind:'channel'\|'profile',id}` → `{confirmation,expiresAt,impact,groups}`；确认凭证随机、不暴露秘密摘要                                                                                  |
| `model.removal.confirm`                       | `{kind,id,confirmation}` → 删除影响；锁内复核设置 revision 和模型快照，成功可幂等重放                                                                                                      |

另有 `model.group.history({workspaceId?,sessionId?}) → {decisions}`：返回本用户最多 100 项最近采用事实，按决定去重，只含身份、时刻、模型、来源和候选原因，不含完整档案或认证摘要。该读取入口已接通，渲染端不得读取内部文档。

原 `model.channel.remove` / `model.profile.remove` 为兼容保留；新界面必须采用新的预览/确认链，不把旧删除入口当成影响确认。

## 验证命令与结果

先构建依赖：`pnpm --filter '@topos/host^...' build`，8 个依赖包通过；未构建其他切片产品。

相关测试最终命令：

```sh
pnpm --filter @topos/host exec vitest run test/model-management.test.ts test/model-groups.test.ts test/model-exchange.test.ts test/local-model-import.test.ts test/model-group-submit.test.ts test/model-auxiliary.test.ts test/thinking-snapshot.test.ts test/session-model.test.ts test/model-doc-concurrency.test.ts test/auxiliary-model-transport.test.ts
pnpm --filter @topos/host typecheck
pnpm --filter @topos/host lint
```

本次最终验证为 **10 文件、32 用例通过**，host typecheck、lint 均退出 0，命令清单不变。新增用例覆盖真实 RPC、队列/传输/重启、策略确定序列与会话固定、用户隔离、损坏保留、组缺失、非法输入身份拒绝、交换取消/过期/幂等/冲突/磁盘失败/改名/子集、静态扫描及链接逃逸、辅助缺席和非法绑定参数。测试不以文案或颜色作为断言。

Red 证据：管理与删除入口分别因 UNKNOWN_METHOD 失败；配置交换去重预览用例因缺 action 失败；模型组提交的重复输入导致两条排队项而失败；辅助用途因未注册入口失败。修正测试环境与调用接线后进入 Green。早期缺依赖产物、别名和临时端口失败不计入行为 Red。

另执行过上述相关文件加以下五个既有文件的回归命令：`test/model.test.ts test/plugin-model-rpc.test.ts test/model-channel-rpc.test.ts test/model-channel-e2e.test.ts test/local-model-provider.test.ts`。该次共 15 文件，10 通过、5 失败；62 用例中 27 通过、35 失败，另 2 个监听异常。失败均在监听前提：临时目录夹具误将沙箱 `listen EPERM` 归为端口占用，真实 HTTP 用例同样 `127.0.0.1 listen EPERM` 并超时。未修改旧夹具/守卫、未反复重试；需指挥在允许监听的环境补跑这五个文件。最终通过集为不需要监听端口的模型相关测试，不代表这五个已验收。

### 变异检验

将 `model-groups.ts` 平滑加权选中后的 `score - total` 改为 `score + total`，执行 `pnpm --filter @topos/host exec vitest run test/model-groups.test.ts`：**1 失败、3 通过**，3:1 序列断言捕获恒选首项。随后由临时副本逐字节还原，`cmp` 退出 0，前后 SHA-256 均为 `02b6adc300304e944d6eb3ab62810a389a340d3b1c1d23bc36b236538cd5b83b`；恢复后相关 31 用例通过。

### Sumi

已按用户指令确认共享 design 边界，读取 task/rubric/context；补显式会话身份后解决钩子与 CLI 会话归属不同造成的边界拒绝。没有改守卫或边界正文。代码收尾后执行 `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：**PASS，退出 0，tier=delta，`check#r20261127001257177-9f6724`**。`git diff --check` 同样退出 0。

因扩展提交契约，额外执行 `node ./node_modules/@fantasticit/sumi/dist/bin.js run check --tier runtime`：`check#r20261126155905956-14cbff` **失败**，阻塞于 `tests/affected-receipt`，缺少 `pnpm verify:affected` 生成的提交树回执，后续 `review/validation` 未通过。只读核对 `tools/verify-affected.mjs` 确认该命令按 HEAD / origin/main 生成回执，不能证明本片尚未提交的新文件；用户禁止本片写 git 对象/引用，且联调由指挥统一执行。因此未伪造回执、未运行超出本片范围的联调，也不宣称 runtime 档通过。需指挥汇聚并提交后补受影响测试回执及该档评审。

## 留项与指挥需协调的问题

1. **C03 标题生成仍阻塞**：S2 的标题存储/带 revision 的生成结果写入端口及 S9 辅助调用输入/结果/真实 usage 契约未合入。S2 spec 目前描述手动 `session.rename`，没有可安全替代的生成结果写端口；本片不实现第二份标题存储，也不把现有 string completion 伪造成 token 事实。推荐两方冻结端口后续接 S3 服务及首轮触发，当前未提供状态保留。
2. **S9 来源快照接线待合入**：本片已提供上述来源捕获及组准入来源；需 S9 使用其拥有的 core/AgentConfig 事件契约接入，历史无事实保持未知。
3. **Claude Code 的协议范围**：已按裁决读取 JSON 和 ANTHROPIC 静态配置；当前 core 仅有兼容 API / 本机客户端，messages 不可无损转换为现有渠道。因此只给可核实的协议不支持预览。若指挥要求本阶段可执行导入，需明确增加真实 messages 传输与渠道协议的实施范围，不能通过协议改名完成。
4. **界面阶段**：消费 S1a 设置壳、集合、控件、token、浮层及任务挂载点；接选择器 ModelSelection 回调、搜索/用途筛选/参数、组最近记录展示、来源失败态、辅助用途页、托管未连接页；补错误/冲突/窄窗事前稿。
5. **原生文件与真机**：导入文件选择、导出保存/不覆盖原子发布、剪贴板回执均待界面桥接，不把 `{content}` 或 `{link}` 当完成通知。需 macOS/Windows 验证权限拒绝、取消/同名、亮暗/窄窗/键盘焦点、减少动态/透明；未进行供应商联网或真实生成验收。

## 第二阶段 B：界面及真实入口

2026-11-26。使用已合入的 S1a `@topos/ui/v6.js` 集合壳、编辑/确认对话框、输入/选择/开关/搜索/菜单原语和主题 token；没有修改 S1a 的公共实现，没有新增依赖、改 lockfile、守卫或提交代码。

### 场景与实现

以下是代码入口覆盖范围，**不是 25 个场景已完成真机视觉验收**。已对照设计包亮暗参考图、窄窗图与 `ux6-models.js` / 设置原型字段；产品运行截图仍受下述环境阻塞。

| 场景     | 页面或组件及接线                                                                     | 偏离与界限                                                                                                                      |
| -------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| 9        | UI `ComposerModel`，app 同名适配器、`ComposerDock` → `submitTurn` → `session.submit` | 使用真实档案、来源、用途、组；无样本模型。隐藏不移除组候选，当前任务选择不改全局默认。                                          |
| 10       | `ComposerThinking` 的 S1a 菜单及当前任务参数                                         | 延续相邻参数入口，未复制原型双栏叠浮层；只列模型真实支持的档位，组选用不混入旧档案参数。                                        |
| 14、15   | 注册 `ModelsSettingsPage` → `ModelCenter` / `model-library`                          | 来源两栏、目录搜索/用途筛选、可见性、分组，均消费真实模型和 presentation 配置。                                                 |
| 16       | `ModelCenter` 既有模型编辑入口                                                       | 继续既有真实参数编辑与保存链，不复制原型固定参数值。                                                                            |
| 17、18   | `provider-editor` 使用 S1a 编辑对话框                                                | 选择提供商或自定义连接，可独立保存空来源；保存不等于连接或读取成功。                                                            |
| 19、20   | `ModelCenter` 既有目录读取、选择、资料补全、手动添加流程                             | 真实能力继续沿既有入口，不伪造目录；失败后保留来源并可重试。                                                                    |
| 21、22   | 注册 `ModelGroupsPage`，`ModelGroupEditor`，最近采用记录                             | 现有组详情走 `CollectionShell.detail`，新建用对话框；顺序、轮转、权重和重选范围可编辑，预览不推进游标。权重为已裁决的新增字段。 |
| 23       | 注册 `AuxiliaryModelsPage` → `model.auxiliary.list/set`                              | 真实贡献用途、兼容模型及取消绑定；标题用途保持未提供，不能保存假绑定。                                                          |
| 90、91   | 同一模型菜单及来源对话框，继承 S1a 浮层和背景上下文                                  | 不再造一套壁纸合成或透明材质；原生观感待真机。                                                                                  |
| 103、104 | `ModelRemovalDialog` → removal.preview / confirm                                     | 显示真实默认、用途、模型组影响；配置变化要求重新确认，不删除历史。                                                              |
| 105      | `ModelGroupsPage` 的 S1a 危险确认                                                    | 删除配置保留历史采用，失败不关闭。                                                                                              |
| 114      | `ModelExchangeDialog` 文件模式 → preview / confirm / cancel                          | 4 MiB 限额、脱敏预览、选择子集、改名、显式凭据确认、默认资格；无密钥配置允许保存待配置来源。                                    |
| 115      | `ModelExportDialog` → exchange.export → Blob 下载或剪贴板                            | 已接真实浏览器动作；下载只表示发起请求，不能证明文件落盘。原生保存、原子不覆盖未接，见留项。                                    |
| 119、120 | 来源读取错误重试、集合无结果态                                                       | 空、加载、失败、无结果分别显示；不会将网络失败伪装成空目录。                                                                    |
| 135      | `ManagedSourceUnavailable` → model.managed.status                                    | 按设计裁决仅真实未连接态，删除样本配额、金额及授权动作。                                                                        |
| 136      | 来源列表上下调整 → presentation.update（revision）                                   | 调整真实来源顺序；来源身份为独立判别联合，不拿字符串哨兵占用渠道 id。                                                           |
| 137、138 | `ModelExchangeDialog` 链接、本机模式                                                 | 共享脱敏草稿和确认事务；本机逐个真实草稿确认，不声称跨草稿原子批量。协议/格式不支持按宿主扫描事实呈现。                         |

真实注册入口为 `app/composition/AppSettings.tsx`，以 `defineSettingsPages` 替换三项占位并提供当前宿主调用端口。实际任务入口由 `AppProviders` 注入连接、`ComposerDock` 注入工作区/会话范围，选组字段贯穿新任务、发送及接管重发；草稿选择在任务创建后清除，避免下一任务继承。只读设置/组操作不再触发整个模型及插件目录重载。

### 新增或增量接口

- `@/features/models/index.js`：`MODEL_SETTINGS_PAGES`、`ModelSettingsProvider`。端口类型在 `@/features/models/model/model-management.js`：`ModelSettingsPort = { run?: ModelAction; models; channels; currentModelId; purposeOptions? }`，`ModelAction(method: string, params: Record<string, unknown>): Promise<unknown>`。注册组件引用稳定，贡献用途沿现有端口透传。
- `@/features/models/application/task-model-choice.js`：`ModelRuntimeProvider`、`TaskModelScope`、`useTaskModelChoice`、`rememberTaskModel`、`clearDraftTaskModel`。只保留当前连接/窗口内的任务选择；不新增跨用户存储。设置读取/保存有端口与请求代际隔离，旧连接结果不能覆盖新连接。
- `@topos/ui/features/models/model/model-selection.js`：`ModelSelection = {kind:'profile';profileId:string;thinkingValue?:string} | {kind:'group';groupId:string}`。既有 `ComposerPayload` 增加可选 `modelSelection`、`inputId`；旧调用不需要改。
- `@topos/ui/features/models/ui/ComposerModel.js`：保留既有 `onSelect`、位置、高度及占位参数；新增可选 `groups`、`selection`、`onChange`、`requirements`、`hiddenProfileIds`、`sourceOrder`、`loading`、`error`、`onOpen`。没有组选择回调时不提供组操作，兼容原调用者。
- `@/features/conversation/data/session-commands.js` 的 `submitTurn`、`@/app/composition/app-flows.js` 的 `takeoverAndResend` 在既有参数末尾增加可选 `modelSelection?: ModelSelection, inputId?: string`；组选用只传组和输入身份，不混入旧档案/thinking 字段。live-state 保留重发所需身份。
- 宿主 `model.exchange.preview` 的 `items[].profiles[]` 增加 `canBeDefault: boolean`；`defaultRequired` 仅在缺默认且本草稿有实际可用候选时为真。未带凭据的分享配置可保存待配置来源，不能成为可用默认；界面以宿主资格为准。旧 DTO 缺资格字段时保留原对话用途兼容。

### 第二阶段 B 验证

构建缺失依赖产物：`pnpm --filter '@topos/app^...' build`（6 包通过），另 `pnpm --filter @topos/ui build` 通过。未执行全仓测试。

```sh
pnpm --filter @topos/app exec vitest run test/features/models test/integration/model-add-flow.test.tsx test/integration/model-action-refresh.test.ts test/app/composition/settings-registration.test.tsx test/app/composition/v6-dialog-behavior.test.tsx
pnpm --filter @topos/host exec vitest run test/model-exchange.test.ts test/local-model-import.test.ts test/model-management.test.ts
pnpm --filter @topos/app typecheck
pnpm --filter @topos/app lint
pnpm --filter @topos/ui typecheck
pnpm --filter @topos/ui lint
pnpm --filter @topos/host typecheck
pnpm --filter @topos/host lint
```

最终界面 **9 文件 40 用例通过，退出 0，无未处理异常**；宿主 **3 文件 11 用例通过**；上述三个包的 typecheck、lint 均退出 0。修改测试的异步清理后另跑 app lint，退出 0。最终 Sumi 记录在下方收尾记录补充。

行为 Red→Green 包括：组提交字段丢失、草稿关闭后迟到未取消、凭据确认、端口切换后的旧请求覆盖、真实来源 id 与说明入口碰撞、默认资格过滤、无密钥分享导入、只读操作不应重载目录。测试不断言颜色或固定产品文案。

一次完整界面验证曾出现 **40 断言通过但退出 1**：React scheduler 在环境销毁后访问 window，定位到交换对话框的迟到 Promise 测试。该测试原先仅同步 cleanup，且 resolve 没有异步 act 边界；改为 await act 等待结算与卸载，不屏蔽异常或增加固定 sleep。孤立运行原测试本就通过，不能声称该异常原先稳定复现；完整重跑结果以收尾记录为准。

**B 变异检验**：把 `session-commands.ts` 的 `modelSelection === undefined` 改成 `!== undefined`，运行 `test/features/models/ui/task-model-picker.test.tsx`，**1 用例失败**，真实 RPC 丢组字段并混入旧字段被捕获。随后从副本逐字节还原，`cmp` 退出 0，前后 SHA-256 均为 `7b8d78f247a30afb837f58c6c8fa99d503f39ff4218e50c691804baedea673ff`。不保留变异实现。

### 第二阶段 B 留项及验证边界

1. C03 标题生成仍需 S2 的带 revision 标题写入端口和 S9 的辅助调用/usage 契约；当前源码未提供，保留未提供状态。现有贡献用途绑定已接通，不另建标题存储或编造 usage。
2. S9 仍需消费 A 节来源快照并接其单一拥有的事件协议；本片不修改 core 事件。
3. 文件导入已接系统浏览器文件选择，链接导出已等待 `clipboard.writeText` 并处理权限失败。文件导出仅 Blob 下载请求；现有公开桥未提供原生保存及原子不覆盖回执，需指挥指定共享保存端口后续接，不能当完整原生保存验收。
4. 本机扫描的 TOML/JSONC 和 messages 协议限制沿用 A 节事实，未新增解析器或传输依赖。
5. **产品视觉及真机未验收**：尝试启动 Vite 时，宿主 `127.0.0.1:29353` 和 Vite `127.0.0.1:5175` 均 `listen EPERM`。未反复重试、未改监听守卫。参考图对照和 jsdom 不替代产品截图；亮暗、580px 窄窗、滚动/键盘焦点、壁纸背景、减少透明/动态、macOS/Windows 文件取消/同名/权限、剪贴板权限需允许启动的真机补验。未进行供应商请求或生成验收。
6. A 节 runtime 档仍需指挥汇聚提交后生成受影响回执及真机材料；本片不写 git 对象或伪造证明。

### 第二阶段 B 收尾检查

`git diff --check` 退出 0；依赖、lockfile、control/tools 守卫均无改动。变异还原后的提交入口哈希再次核对一致。

第一次最终 `sumi run check`（`check#r20261127010627214-9c81bc`）因运行期间写入本回执而主动 BLOCKED，未产生可采信检查结果。停止文件写入后重跑，不绕过输入变化保护。

重跑结果：**PASS，退出 0，tier=delta，`check#r20261127010752766-5397eb`**。该轮结束后仅补记本结果；产品代码和测试未再修改。runtime 与真机验证的留项不因 delta 通过而视为完成。

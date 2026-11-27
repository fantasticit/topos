# S3 模型：第二阶段 A 实施回执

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

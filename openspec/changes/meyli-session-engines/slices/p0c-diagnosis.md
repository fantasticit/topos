# P0-C 诊断：外部运行指派任务时执行者身份没有稳定引用

2026-12-01 · 诊断代理 · 只诊断不实现；基线为工作区 `codex-ux6-engine` 当前树。路径一律相对仓库根。
依据：`specs/engine/boundary.md`（含 H01 已批准）、`approval.md`「用户审批结果」、`research/verification.md`「P0 实现切分建议」第 4 条、`research/plan.md`「现状根因」第 5 条、`control/rules/plugin-boundary.md`。
本诊断不触碰 `slices/p0b-*`。

## 0. 结论（先读这一段）

**根因**：执行者是谁，这件事只存在于外部插件自己的任务快照 `ExternalTask.profile` 里（`task-manager.ts:111` 派发时 `structuredClone`）。它跨出插件的三条通道都没有带出这份身份：

1. **work 信封**：`externalWorkAssignee` 只放执行定位参数 `taskId / instructionId`，不放身份；而 work 信封上唯一的身份栏 `ExtensionAssignee.ref` 被定义成**并发键**，不能拿来放档案身份（实验 E2）。
2. **会话展示**：只有 `executorIcon`（单张图、无名称、无深色档），而且读的是**当前**配置，不是实际执行时的快照；会话头部根本不读它。
3. **回复段头**：实时帧带名称和品牌种子，但「消息工具发布」与「结果重放」这两条路径只带名称字符串。

所以界面上能看到的只有显示字符串（父项标题「外部任务 · 名称」、通用标签「Agent 运行时」），没有可追的引用。两份同名档案在任务列表里分不开（实验 E1）。

**修复形状**：在 work 插件的信封与线上视图里，新增一栏与并发键分开的**展示身份**；外部插件只用任务快照填它；结算条件写改用已落盘的信封，不再现拼。H01 不能复用 `identity` 字段（实验 E5）：需要在会话展示契约里加一个中性的执行者身份字段，由会话头部消费。

**需要用户拍板的事见 §8**：共 5 项，涉及任务列表标签文字、头部替换后人设附属控件去留、头部显示当前绑定还是最近实际执行者、图标缺席时的占位、同名档案在界面上是否需要区分。

## 1. 现象与范围

- 任务列表（work 清单卡与活动面板）里，外部运行的指令项一律显示「Agent 运行时」标签（`packages/topos-plugin-work/src/display-labels.ts:29`）。显示用户档案名的只有父项标题（`packages/topos-plugin-external-agent/src/task-work.ts:95`），而那是一段显示字符串。
- 给模型看的工作项视图把执行者转述成 `执行者：topos.external-agent（taskId=…, instructionId=…）`（`packages/topos-plugin-work/src/view.ts:297-298`），里面没有档案身份。
- H01（已批准）：使用本机运行时的会话，会话头部和回复头像要换成引擎图标与名称。当前头部只在会话有 `presentation.identity` 时才画身份栏（`packages/topos-app/src/app/composition/WorkspaceHeader.tsx:53-63`），完全不读 `executorIcon`。

## 2. 证据链（文件:行）

### 2.1 档案与稳定引用在哪里

| 事实                                                                                                                             | 位置                                                                      |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 档案结构：`id / name / provider / command / model / effort`                                                                      | `packages/topos-plugin-external-agent/src/ports.ts:9-21`                  |
| `id` 在配置内唯一，格式 `^[a-z0-9][a-z0-9-]{0,31}$`；**显示名允许重复**                                                          | `src/config.ts:72-73`、`:174`、`:188`                                     |
| 同一 `id` 可以被编辑（换程序、换提供方）、删除后再建                                                                             | `src/config.ts:229-258`（`upsertExternalProfile` 按 id 替换）、`:290-299` |
| 任务派发时把档案**整份快照**进任务                                                                                               | `src/task-manager.ts:111`                                                 |
| 对话复用旧任务，要求 `id + provider + command + model + name + effort` 全部相同，否则另起任务 → 一个任务的快照就是它的实际执行者 | `src/conversation.ts:89-97`、`:128-141`                                   |
| 恢复、取消、结算全部基于任务记录，不重新读配置                                                                                   | `src/task-lifecycle.ts:100-136`、`src/task-repository.ts:262-266`         |
| 会话绑定只记档案 id（`agent`）                                                                                                   | `src/session-binding.ts:5-8`                                              |

**结论**：插件内部已经有公开、稳定的引用 `profile.id`，并且有不可变的快照 `task.profile`。缺的不是引用本身，而是把它带出插件的通道。

### 2.2 work 描述符：信封里没有身份，唯一的身份栏是并发键

1. 信封构造：`packages/topos-plugin-external-agent/src/work-execution.ts:21-27`，`params: { taskId, instructionId }`，不写 `ref`。
2. 信封识别：`work-execution.ts:59` 用 `sameWorkAssignee(assignee, externalWorkAssignee(taskId, instructionId))` **按原样重建再全等比较**；信封多出任何一个字段都会被判为「外部执行者指派无效」。
3. 条件写：`src/task-work.ts:47`（开始）与 `:161`（结算）的 `ifAssignee` 也是现拼的 `externalWorkAssignee(...)`；`packages/topos-plugin-work/src/update-condition.ts:15-16` 做全等比较；失配返回 `stale-write`，被 `task-work.ts:54` 和 `:169-170` **静默吞掉**。
4. work 信封定义：`packages/topos-plugin-work/src/types.ts:114-140`。`ref` 是「实例身份」，会随线上视图发出（`publish.ts:61-65` → `wire/view.ts:174 assigneeRef`），**同时**是闸门的并发键（`gates.ts:73-120`：带 `ref` 的项退出层锁，改为「同一个 ref 一次只承接一项」）。
5. 线上视图只有不透明的派发键：`wire/view.ts:154 assignee`；增量比较只看 `assignee / assigneeRef`（`wire/sync.ts:76,86`）。
6. 展示：`presentation.ts:83`（清单卡标签）与 `:191`（活动面板标签）都调 `assigneeTagOf(item.assignee)`，只按派发键查表（`display-labels.ts:27-44`）。
7. 同一会话的工作区存储按 `workspaceId + ownerSessionId` 共享（`packages/topos-plugin-external-agent/src/service.ts:133`）。同一档案在不同项目目录下会是**两个并行任务**（`conversation.ts:91-96` 按项目筛选），挂在同一个 work 存储里。

### 2.3 会话身份：`executorIcon` 只有图，读当前配置，头部不消费

1. 投影：`packages/topos-plugin-external-agent/src/node/session-input/index.ts:177-204`。`icons` 的类型只有 `{ id, src }`，**丢了深色档 `darkSrc`**（清单里有深色档的条目在 `package.json` 的 `brandIcons`）。
2. 来源判定：`src/node/session-input/session-source.ts:14-20`。有绑定时，按 `binding.agent` 去读**当前配置**里该档案的 `provider`；只有档案被删了才退到任务快照（`:22-30`）。只返回 `provider`，不返回名称。
3. 契约：`packages/topos-plugin-contract/src/types.ts:425-430`，`executorIcon?: string`，注释写着「实际执行者的图像；与会话来源分开，避免两个贡献方争用来源字段」。这是现成的、中性的先例。
4. 宿主合并：`packages/topos-plugin-runtime/src/session-projections.ts:60-72`，**同一字段两个贡献方就抛 `DUPLICATE_SESSION_PROJECTION`**。宿主列会话、解析会话、恢复都调它（`packages/topos-host/src/session-list.ts:20`、`session-resolve.ts:12`、`host.ts:602` 等）。
5. 消费者：`executorIcon` 只有侧栏一处（`packages/topos-app/src/features/conversation/ui/SidebarSessionRow.tsx:74`，经 `ProviderIcon`，单图，无深色档）。头部 `WorkspaceHeader.tsx:49-63` 只认 `identity`。
6. 人设身份：`identity` 由人设类贡献方提供（`packages/topos-plugin-companions/src/plugin.ts:33-55`）。它在平台上带着一串附属行为：隐藏任务工具（`WorkspaceHeader.tsx:51` → `AppWorkbar.tsx:163-165`）、检查器走 `identity` 档（`inspector-visibility.ts:25`、`ConversationWorkspace.tsx:350`）、输入框占位语「你好，{name}！」（`AppComposer.tsx:298-306`）、宿主回合头像与紧凑消息（`AppTranscript.tsx:552-556`、`:717`）。
7. `identity.avatar` 只接受 `png / jpeg / webp`（`packages/topos-plugin-contract/src/session-presentation-parser.ts:5-11`）。品牌图标是 `svg+xml`（`packages/topos-app/src/features/capabilities/model/plugin-catalog-brand-icons.ts:11`），放不进去。

### 2.4 回复头像：实时帧已经具备，两条旁路缺品牌种子

1. 实时与恢复帧：`src/conversation-message.ts:54-66` `speakerOfTask` 取任务快照的 `name` 和 `product = provider`；`live-presentation.ts:178-335`、`presentation-restore.ts:146-148,242,273-275` 都用它。
2. 平台渲染：`packages/topos-core/src/protocol/speech.ts:12-17` 的 `ExtensionSpeaker { name, product }`；`AppTranscript.tsx:552-561` `TurnFace` 对另一位发言者画 `BrandIcon seed={product}`，种子查不到时退回终端图标；段头名字取 `whose ?? speaker ?? identity.name`（`:603`）。**H01 的回复头像在实时与恢复路径上，现有机制已经能承载。**
3. 旁路一：消息工具发布的消息。`src/conversation-messaging.ts:162-170` 只写 `author: task.profile.name`；`src/session-events.ts:80` 把字符串作者传给 `externalMessageEvent`，后者在 `conversation-message.ts:84` 包成 `{ name }`，**没有 `product`**。这条事件会落进会话日志，所以重放时同样缺。
4. 旁路二：结果重放。`src/task-execution.ts:282` 的收件箱载荷只有 `agentName`；`session-events.ts:117-120` 用它生成发言者，同样没有 `product`。只有当 `presentationRecorded` 不为真时才会走到这条（`service.ts:60`，宿主是否接了 `observeExecution` 决定）。

## 3. 实验（判别性证据）

探针放在各包 `test/` 下，用真实入口跑完后已删除，工作树无残留。

| 编号 | 做法                                                                                             | 结果                                                                                                                                                                                          | 证明了什么                                                                                       |
| ---- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| E1   | 用真实的 `createExternalManager().dispatch` 派两份同名档案（id 分别为 `p-a`、`p-b`，提供方不同） | 两条指令项的信封都只有 `{ taskId, instructionId }`，不含任何档案 id；两个父项标题都是「外部任务 · 同名」；`workItemViewOf` 无 `assigneeRef`；`workCardDisplayOf` 两条的标签都是同一枚通用标签 | 任务列表只有显示字符串，同名档案无法区分；引用只活在任务记录里                                   |
| E2   | 两个父项下各一条外部指令项，信封带相同 `ref`（模拟「把档案 id 塞进 ref」），先后改为进行中       | 带相同 `ref`：第二条被拒，`layer-busy`。不带 `ref`：两条都成功                                                                                                                                | 把档案 id 放进 `ref` 会让同一档案的并行任务互相阻塞，属于行为回归                                |
| E3   | 取真实派发出的旧项，构造「加了字段的信封」                                                       | `externalWorkExecution` 判定为无效；`sameWorkAssignee(旧信封, 新信封) === false`；拿新信封做 `ifAssignee` 条件写，结果是 `stale-write`                                                        | 只给 `externalWorkAssignee` 加字段，会让升级前落盘的项被执行者拒认，而且结算被静默吞掉，永久卡住 |
| E4   | 绑定会话到档案 `mine`（提供方甲），产生一条执行事实；再把同一 id 的提供方改为乙；最后删除档案    | 来源：编辑前为甲，编辑后变成乙，而 `speakerOfTask` 仍是甲；删除后退回到任务快照的甲                                                                                                           | 会话层的「执行者」读的是当前配置，与回复段头（快照）可能不一致                                   |
| E5   | 两个中性夹具贡献方同时投影 `identity`；再用 svg 头像解析 `identity`                              | `DUPLICATE_SESSION_PROJECTION：identity 同时由 … 与 … 提供`；svg 头像返回 `undefined`                                                                                                         | H01 不能复用 `identity`：人设会话会直接报错，品牌矢量图也进不去                                  |

## 4. 被证伪或修正的假设

1. **「任务列表完全没有执行者」**：部分不成立。父项标题里有档案名（`task-work.ts:95`），但那是显示字符串，同名时会串，而且叶子项只有通用标签。问题的准确说法是**没有引用**，不是**没有字**。
2. **「给 `ExtensionAssignee.ref` 填上档案 id 就行」**：被 E2 证伪。`ref` 是并发键（团队成员「一人一次一件」，`gates.ts:25`），档案不是实例。同一档案可以同时跑多个任务。
3. **「在 `externalWorkAssignee` 里加一个参数就行」**：被 E3 证伪。识别逻辑与两处条件写都是现拼后全等比较，失败又被静默吞掉。必须同时改成「以落盘信封为准」，并兼容旧形状。
4. **「回复头像缺引擎身份」**：大体不成立。实时与恢复帧已经带名称和品牌种子，平台也已按种子画图。只剩 §2.4 的两条旁路。
5. **「H01 直接投影 `identity` 即可」**：被 E5 和 §2.3 第 6、7 条证伪。字段归属冲突会抛错；矢量图被拒收；而且会连带触发人设会话的整串附属行为。
6. **「会话来源图标就是实际执行者」**：被 E4 修正。有绑定时，它表示「当前配置下这个绑定的提供方」，不是「最近一次实际执行者」。二者哪一个才是 H01 要的，需要用户决定（§8 D2）。

## 5. 建议修复（按层；字段名为建议，实施时以评审为准）

### 5.1 work 插件（`@topos/plugin-work`，插件包，不是平台）

- `src/types.ts:114-140`：`ExtensionAssignee` 新增可选栏 **`performer?: { readonly ref: string; readonly label: string }`**，意思是「实际承接这一项的那一位的展示身份」。
  - 必须与 `ref`（并发键）分开。闸门 `gates.ts:73` 一个字都不改；补一条注释说明 `performer` 不参与并发。
  - `ref` 是不透明串，本包不解释；`label` 是可直接显示的名字。本包不查任何表。
  - 备选名：`assigneeIdentity`、`display`。不要用 `executor`，会和执行体 `WorkExecutor` 混淆。
- `src/publish.ts:61-65` 与 `src/wire/view.ts:154-174`：线上视图新增 `performer?: { ref; label }`，空缺或空串时不写。按既有「加字段是次版本」的规矩递增对应协议次版本。
- `src/wire/sync.ts:76-89`：`sameWorkItemView` 必须比较 `performer`。不比较的话，改派不发帧，`assigneeRef` 那段注释记录过同一种翻车。
- `src/display-labels.ts:35-44` 与 `src/presentation.ts:83,191`：`assigneeTagOf` 改为收线上视图，有 `performer.label` 时用它，没有时维持现状（旧项、不提供身份的执行者自然降级到通用标签）。**这是文字变化，见 §8 D3。**
- `src/view.ts:297-298`（给模型看的视图）：P0 建议**不改**。改了会改变注入正文与幂等指纹，而且 P0 没有需求方。

### 5.2 外部运行插件（`@topos/plugin-external-agent`）

- `src/work-execution.ts:21-27`：改成 `externalWorkAssignee(task, instructionId)`，从 **`task.profile` 快照**填 `performer = { ref: task.profile.id, label: task.profile.name }`。**不准读当前配置。**
- `src/work-execution.ts:45-64`：识别改成「`params` 的两项合法、`performer` 缺席或结构合法」。不再用现拼信封全等比较；或者用该项自己的 `performer` 重建后再比较。旧项（无 `performer`）必须仍被接受。
- `src/task-work.ts:47,161`：`ifAssignee` 改用**已落盘的信封**（`attempt.assignee` / `expected.assignee`，退到 `instruction.workItem?.assignee`），只有拿不到时才现拼。`task-work.ts:118` 建项时写入新信封。
- `src/node/session-input/session-source.ts:8-31` 与 `index.ts:177-204`：返回 `{ name, provider }`，不再只返回 `provider`。投影新增的中性会话字段见 §5.3。取当前绑定还是最近实际执行者，按 §8 D2 的决定。
- 回复段头的两条旁路：`conversation-messaging.ts:162-170` 的载荷加 `product: task.profile.provider`，`session-events.ts:80` 把它带进发言者；`task-execution.ts:282` 的收件箱载荷加同一项，`session-events.ts:117-120` 带进发言者。旧事件没有这一项，自然降级到终端图标。
- `ref` 取 `profile.id`。风险：同一 id 删除后再建，就是另一个执行者（见 §7）。如果要更强的唯一性，可以用 `conversation.ts:128` 的 `profileKey` 摘要截短后拼在 id 后面。这仍是插件自有的不透明串，平台与 work 插件都不解析。

### 5.3 平台（H01；只加中性原语）

- `packages/topos-plugin-contract/src/types.ts:425-430`：`PluginSessionPresentation` 新增 **`executor?: { readonly name: string; readonly brand?: string }`**。`brand` 与 `ExtensionSpeaker.product` 同义，是品牌图标种子，由插件清单的 `brandIcons` 解析，亮暗两档都有。协议次版本递增。
  - 保留 `executorIcon`，侧栏继续可用。也可以让侧栏优先用 `executor.brand`，顺带解决深色档丢失。
  - 字段的单一归属规则（`session-projections.ts:60-72`）不变：`executor` 由实际执行者贡献，`identity` 由人设贡献，二者不冲突（E5 的报错就此消失）。
- 解析：`packages/topos-app/src/platform/host/contracts/session-presentation.ts:9-24` 增加 `executor` 的闭合解析；`plugin-contract` 里配一个 `sessionExecutorOf`。
- 消费：`WorkspaceHeader.tsx:49-63` 在 `executor` 存在时渲染执行者身份栏（品牌图标 + 名称），优先于 `identity`。`SessionIdentityHeader.tsx:32-37` 的身份栏可以抽出复用，图标位换成 `BrandIcon seed`，种子查不到时的占位按 §8 D4 的决定。
- `TurnFace`（`AppTranscript.tsx:552-561`）**不需要改**：引擎会话的回复都是带发言者的帧，已经按种子画图。
- 平台测试只用「示例插件甲 / 乙」和中性种子。平台包里不得出现任何品牌词或插件标识，由 `@topos/plugin-acceptance` 的 `platform-neutral-vocabulary` 和 `platform-plugin-ownership` 把关。

### 5.4 依赖与降级

- 外部运行插件对 work 插件是**必需依赖**（`packages/topos-plugin-external-agent/package.json` 的 `dependencies` 中 `required: true`，同时在 `requires` 与 `runtimeDependencies` 中），而且已消费 `@topos/plugin-work.executors` 槽。`performer` 只是 work 公开类型的增量，不需要新增依赖，也不走 `peers`（这里是同步类型契约加执行槽，不是插件间调用）。
- 外部运行插件停用或卸载：`performer.label` 已落在工作项上，任务列表仍显示当时的名字。会话的 `executor` 投影消失后，头部回到现状（有人设就显示人设，没有就不显示）。这是显式降级，不需要新文字。
- 品牌图标查不到（目录未就绪、种子撞名被丢弃，见 `plugin-catalog-brand-icons.ts:51-57`）：回复头像回到终端图标（现状）；头部按 D4 的决定处理。
- 团队插件（可选依赖）：成员项用自己的 `ref`（`member:<团队>:<成员名>`）。外部运行插件给成员任务建的指令项也会带上 `performer`，团队面板只读 `assigneeRef`（`team-activity-data.ts:622-626`），不受影响。

## 6. 回归测试与变异思路

| 层            | 用例（测行为，不断言文案或颜色）                                                                                                         | 变异：改坏这一处，应该变红                                          |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| work 闸门     | 两个父项下各一条、`performer.ref` 相同、都没有 `ref` 的项，可以同时进行中（E2 的反面）                                                   | 让 `assigneeRefOf` 改读 `performer.ref` → 红                        |
| work 线上视图 | `performer` 上线；空串不写；只改 `performer` 时 `sameWorkItemView` 判为变化                                                              | 删掉 `sync.ts` 里那一项比较 → 红；删掉 `publish.ts` 的投影 → 红     |
| work 展示     | 清单卡与活动面板的执行者标签取自 `performer.label`；两个标签相同但 `ref` 不同的项，键与身份仍然分开                                      | `assigneeTagOf` 忽略 `performer` → 红（断言来源字段，不断言具体字） |
| 外部 · 指派   | 两份同名档案派发：两条指令项的 `performer.ref` 分别等于各自 `task.profile.id`（E1 改成断言）                                             | `performer` 改为从当前配置按名称查 → 红                             |
| 外部 · 快照   | 派发后编辑档案（换名、换提供方）：已有指令项的 `performer` 不变；重试或续发仍挂在原任务快照上                                            | 改为读当前配置 → 红                                                 |
| 外部 · 升级   | 先落一条无 `performer` 的旧项，再走开始、失败、取消、重启恢复（`settlePending`、`reconcileTerminalWork`）：都能结算到终态（E3 改成断言） | 把 `ifAssignee` 改回现拼 → 旧项停在原状态 → 红                      |
| 外部 · 识别   | `externalWorkExecution` 同时接受新旧两种形状，拒绝 `params` 不合法或 `performer` 结构不合法的                                            | 恢复全等比较 → 新项被拒 → 红                                        |
| 外部 · 段头   | 消息工具发布与结果重放生成的发言者都带 `product`                                                                                         | 删掉 `product` 透传 → 红                                            |
| 平台 · 投影   | 示例插件甲投 `identity`、示例插件乙投 `executor`：合并成功，两个字段各归其主；乙也投 `identity` 时仍然报错                               | 去掉 `executor` 的解析 → 红                                         |
| 平台 · 头部   | 有 `executor` 时头部渲染执行者身份栏，按种子解析图标（断言数据属性与种子，不断言文字和颜色）；种子查不到时走占位                         | 头部仍只读 `identity` → 红                                          |
| 端到端        | 真实选择档案 → 派发 → work 描述符 → 任务列表标签 → 会话头部 → 重启恢复后一致（P0-D 合并验收）                                            | 任意一层断开 → 红                                                   |

变异按项目规矩逐条记录：改坏一处 → 跑用例 → 记录变红条数 → 逐字节还原。

## 7. 未覆盖的风险

- 本次没有在桌面真机或浏览器里运行，没有亮暗、窄窗、键盘方面的证据；头部替换后与人设附属行为的交互只读了代码。
- 同一 `profile.id` 删除后再建：用 `id` 作 `ref` 会把两个不同的执行者当成同一个引用。展示上靠快照里的 `label` 不会出错，但以后若有消费者按 `ref` 归组，就会混在一起。§5.2 给了用摘要加强的办法。
- 品牌图标种子是全局表，先到先得（`plugin-catalog-brand-icons.ts:37-62`）。两个插件声明同一个种子时，后到者的图会被丢弃。这是现状风险，H01 会放大它的可见度。
- `executorIcon` 与新的 `executor` 同时存在会形成两个事实来源。建议侧栏改为从 `executor` 派生，并给 `executorIcon` 标注为兼容字段。
- 升级前落盘的项永远没有 `performer`，任务列表会继续显示通用标签。不做回填：回填要从当前配置反推，正是本诊断要避免的事。
- 命令行组合根没有界面，但 work 线上视图的次版本递增会影响所有读取 work 帧的客户端。旧客户端应按「次版本不同则接受」忽略新字段，需要在实现时用现有协议用例确认。
- 团队成员任务由外部运行插件执行时，`performer.label` 是档案名，团队面板显示的是成员名，两者可能同屏出现。是否构成「同一内容出现两次」需要在 P0-D 截图核对。

## 8. 需要用户决定的事项（不自行决定）

- **D1　头部替换后，人设的附属控件和行为去留**：在人设会话里改用本机运行时后，头部换成引擎身份（H01）。人设的设置入口按钮（`SessionIdentityHeader.tsx:48-62`）、隐藏任务工具、检查器的人设档、输入框占位语「你好，{人设名}！」是保留还是随之切换？S13 图稿的头部只有图标和名称、没有设置按钮，但图稿没有回答其余几项。
- **D2　头部显示哪一位执行者**：是「当前绑定的档案」（下一轮由谁执行，档案被编辑后跟着变），还是「最近一次实际执行的档案」（与回复段头一致）？E4 证明二者会不一致。
- **D3　任务列表的执行者标签**：从通用标签「Agent 运行时」改为显示用户自己的档案名（例如用户起的名字）。这属于任务列表里的文字变化。是否算在 H01 的批准范围内，还是需要单独批准？任务列表里不加图标，那会是新元素，未批准。
- **D4　品牌图标查不到时，头部显示什么**：沿用回复头像的终端图标占位，还是不显示图标、只显示名称？这是头部的一种新状态。
- **D5　同名档案在界面上是否需要区分**：引用已经分开、不会串，但两个同名档案在头部和任务列表里看起来完全一样。如果需要区分，就要新增文字或元素，需要另行设计和审批；不需要的话维持现状即可。

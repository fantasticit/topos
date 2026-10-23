# 硬切 C2：Memory 平台领域知识归零诊断

> 基线：`feat-plugin-hardcut-decisions`，`HEAD=13681913`（叠在 PR #234 上），2026-10-07。
> 只记录事实与实施切片，不改生产代码。裁决优先级：design §23 > §14 > 其余。
> 「由 A/B1 删除」的项不在本切片设计迁移，只写 C2 落地前应看到的状态。

## 1. 结论（先说坏消息与好消息）

1. **台账 `@topos/plugin-memory` 行的残留描述已部分过期。**Host/CLI 源码对 Memory 的**代码**引用已经是零：
   `rg -n "plugin-memory|topos\.memory|MEMORY_|organizer|repository|coordinator" packages/topos-{host,cli}/src`
   只命中注释、`ENV_KEYS.memory` 与 `redact.ts` 一行事件规则。repository/coordinator/候选整理/设置均已归 owner
   （`proposal-owner.ts:149` 以 `auxiliaryModelSlots` 声明两槽；设置走 `memory.settings.get/update` control 与
   `plugin-settings/memory.json`，迁移入口 `migrate.ts` 已覆盖 `/memoryProposals` 与旧绑定）。
   「Host 识别 Memory 模型槽并临时提供 repository/coordinator、候选整理模型与设置」**不再成立**，实施代理不要
   去找不存在的代码；关闭时把台账该格改写为本文 §2 的真实残留。
2. **真实残留集中在 Core 词汇（5 处）、App（Memory 设置页整块 + 回放/转录解释）和一个跨插件安全口子。**
3. **安全问题仍然成立，但它不是 Memory 的口子，而是平台模型绑定面的 fail-open 设计**（§3.0）。Memory 的两槽
   已走 owner-bound；当前唯一的 legacy 消费者是 `@topos/plugin-image-understanding`。
4. 关闭 C2 需要 **4 个通用原语**（§4），其中 2 个与 C4–C7 共享，必须单独提交、先落地，否则会出现 5 份各写各的实现。
5. 界面改动**不是**纯搬迁：设置导航分组标题、弹窗覆盖范围都会变，**必须先出 UX 初稿 S-MEMORY-01**（§6）。

## 2. 残留清单（按领域字节扫描，不按包名）

扫描词：`memory.injected`、`topos.memory`、`memory_(write|search|update|remove)`、`MEMORY_SCOPES`、`MemoryScope`、
`MemoryInjectedEvent`、replay kind `'memory'`、`memory-injection`/`memory-organizer`、`memoryDir`/`paths.memory`、
`TOPOS_MEMORY`、`features/memory`、`memory.*` control 方法、设置页 pane `'memory'`。泛义 `memory`（InMemory 存储、
`--memory` 沙箱参数、React「记忆化」注释、Desktop entitlements 的 `allow-unsigned-executable-memory`）不算。

### 2.1 Core（`packages/topos-core`）

| 位置                                                                                                                                                                                                                      | 内容                                                | 去向                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `src/session/types.ts:165-191`                                                                                                                                                                                            | `MEMORY_SCOPES`/`MemoryScope`/`MemoryInjectedEvent` | 删除；owner 自持（§3.1）                                                                        |
| `src/session/types.ts:522`                                                                                                                                                                                                | `SessionEvent` 联合中的 `MemoryInjectedEvent`       | 删除                                                                                            |
| `src/session/index.ts:26,27,57`、`src/index.ts:241,242,280`                                                                                                                                                               | 上述三符号导出                                      | 删除                                                                                            |
| `src/observability/replay.ts:291-298`                                                                                                                                                                                     | `legacyNativeEntryOf` 的 `memory.injected` 分支     | **由 B1 删除**（canonical fallback）                                                            |
| `src/observability/types.ts:14,340,440-445`                                                                                                                                                                               | `REPLAY_ENTRY_KINDS` 的 `'memory'` 与条目形状       | 删除（C2-1）                                                                                    |
| `src/observability/replay-entry-validation.ts:11-16,151-152,255`                                                                                                                                                          | `memory` kind 校验                                  | 删除（C2-1）                                                                                    |
| `src/scope/home.ts:8,12,46,59,156,170`                                                                                                                                                                                    | `UserPaths.memoryDir`、`WorkspacePaths.memory`      | 换成通用 `dataDir(name)`（§4.3）                                                                |
| `src/composition/interceptors.ts:119-140,161`                                                                                                                                                                             | `RUN_INTERCEPTOR_ORDERS['memory-injection'          | 'memory-organizer']`                                                                            | 中性座次名（§4.4） |
| 注释：`extension/index.ts:50`、`composition/tools.ts:234-240`、`prompt-flags.ts:18`、`prompt/watch.ts:57,131`、`scope/runtime-access.ts:399`、`session/derive.ts:247`、`session/model-visible.ts:282`、`index.ts:458-461` | 点名 Memory 包/事件                                 | 改中性措辞；`protocol/version.ts:297-305` 与 `kernel-plugin-contrib.ts:203` 由 B1/A3 改写或删除 |

### 2.2 Host（`packages/topos-host`）——代码已清零，只剩共享口子与测试数据

- `src/run-wiring.ts:361,378`：`createPluginModelBindingAccess(doc, slots.legacy)` 注入共享 `AgentConfig`
  的 `topos.platform.model-bindings`——安全口子（§3.0），不是 Memory 字节。
- 注释：`src/summon-log.ts:34`、`src/run-wiring.ts:266,439`、`src/command-capability.ts:9`。
- 测试：`test/model.test.ts:119-122`、`test/model-channel-rpc.test.ts:345-470`（用真实槽键
  `topos.memory:organizer`/`capability.set-model {id:'memory'}` 当样本）、`test/control-desktop-rpc.test.ts:142-149`
  （断言已退役的 `desktop.remember-memory-proposals` 被拒、`memoryProposals` 缺席）。

### 2.3 CLI（`packages/topos-cli`）

- `src/commands/config.ts:44`：`ENV_KEYS.memory = 'TOPOS_MEMORY'`——全仓零消费者（门闩已由 manifest
  `environmentKey` 经 `cli.ts:63`/`plugin-enabled-policy.ts:11` 通用读取），直接删。
- `src/report/redact.ts:308`：`'memory.injected'` 规则。该表是 `Record<SessionEventType, FieldMap>`，
  Core 联合删掉后**必须同一提交删**，否则编译红。
- `src/commands/runtime-plugin-wiring.ts:33`、`runtime-capabilities.ts:72`：legacy 注入（§3.0）。
- 注释：`src/commands/runtime-run-body.ts:209`（「CLI 暂时只递入尚未迁出的向量模型端口」已不实）。
- 测试：`test/report/redact.test.ts:176-182`（`topos-memory.recalled` 合成名改中性）、
  `test/commands/replay.test.ts:387`（v1 `memory.injected` 回放，**由 B1 删除**）、
  `test/commands/turn-budget.test.ts:40-46`（借真实 `memory_search` 当「必定成功的工具」，改合成工具）。

### 2.4 App（`packages/topos-app`）——最大块

- `src/features/memory/**` 13 个文件（`MemoryCenter.tsx` 567 行、`memory-center.module.css` 204 行、
  `data/memory-commands.ts` 269 行含 DTO 校验与用户文案、`model/*`）。数据已经走通用
  `callPluginControl`（`memory-commands.ts:139-268`），**但 DTO、校验、文案、交互状态机都由 App 拥有**。
- 组合：`src/app/composition/settings-nav.ts:20,24,41,53,75`（pane `'memory'`、分组 `model-memory`
  「模型与记忆」）、`AppSettings.tsx:18-19,77,92,186-187,372-376`、`settings-panel.ts:6,82,132`、
  `use-settings-ports.ts:8,58`；注释 `AppWorkspace.tsx:338`、`lazy-overlays.tsx:8`。
- 回放：`src/features/diagnostics/model/session-replay-view.ts:37-41`（`MemoryScope`）、`53`（`memory: '旧版记忆记录'`）、
  `68-73`（`MEMORY_SCOPE_LABELS`）、`153-154`（`contextEffect: 'historical-only'`）、`213-219`、`312-357`
  （`extType === 'topos.memory.context'` 三处分支与 `memoryContextDetail`）、`361`、`376`、`525-529`（`BODY_KINDS`
  与 `MemoryContextEntry`）。
- 转录：`src/features/conversation/model/transcript/tool-input.ts:167-175`（四个 `memory_*` 入参摘要）。
- 测试：`test/features/memory/**`（2 份）、`test/integration/memory-settings.test.tsx`、
  `test/app/composition/settings-nav.test.ts:36-58`、`test/integration/settings-frame.test.tsx:112`、
  `test/features/diagnostics/model/session-replay-view.test.ts:18,86,101,176`、
  `test/integration/replay-center.test.tsx:97-104,264`。
  `test/integration/workspace-memory.test.ts` 测的是「最近工作区记忆」，**与 Memory 插件无关，不动**。

### 2.5 Desktop（`packages/topos-desktop`）

零残留（`src-tauri/entitlements.plist` 的 executable-memory 是 V8 权限）。已有
`plugin-acceptance/test/package/memory-desktop-ownership.test.ts` 守着包名，C2 只需把它并入 §7 的统一门禁。

### 2.6 平台五包之外但必须同批处理

- `@topos/plugin-trajectory/src/model/other-entry-projection.ts:36,115`：同样点名解释 `topos.memory.context`。
  不在关闭判据内，但 §4.1 原语落地后应在同提交改读 owner presentation，否则同一份语义两处维护。
- `@topos/ui/src/shared/lib/process-names.ts:40-43`、`agent-identity.ts:217-225`：工具 id 点名表，
  **由 B1 删除**（工具 legacy v1 展示 fallback）。C2 落地前它们应已消失；若未消失，不得在 C2 里补。
- `@topos/plugin-context`：`package.json:121` devDependency + 6 份测试 import `@topos/plugin-memory`
  （`test/memory-across-compaction.test.ts` 等）。不搬就无法满足「删该插件包后全仓构建通过」——归 C1（§9）。

## 3. 子提交清单（按依赖排序）

### C2-0 安全：撤销共享 legacy `resolve`（与 B1 无依赖，可最先合）

**问题（实锤）**：`plugin-node-api/src/model-binding-access.ts:53-60` 的 `createPluginModelBindingAccess` 返回带
`resolve(key) → {profile, apiKey}` 的 facade，Host `run-wiring.ts:378`、CLI `runtime-plugin-wiring.ts:33` 把它放进
**所有插件共享**的 `AgentConfig.extensions['topos.platform.model-bindings']`。任意同进程插件的 tool/agent extension
都能 `resolve('<别人的槽键>')` 拿到明文 apiKey。更糟的是 `plugin-runtime/src/model-binding-slots.ts:109-157`
把 legacy 定义为「全部已启用槽 **减去** 声明了 owner-bound 贡献的槽」——**缺省放行**：某个 owner 的 run/tool
贡献在某个产品形态下没登记（加载失败、贡献改名、CLI 未装该贡献），它的槽就静默落进共享口袋。
§14.3「插件不能读取其他插件的绑定」当前不成立。

**修法（最小）**：

1. `@topos/plugin-image-understanding/src/plugin.ts:44-48`：工具改用既有原语
   `ownerBoundModelToolExtensionContribution(IMAGE_UNDERSTANDING_MODEL_SLOT.key, (bound) => …)`（与
   `plugin-image-generation/src/plugin.ts:15` 同形态）；`runtime.ts:62-77` 改为接收 `bound` 参数，不再读 config。
   绑定经 `agent-materialization.ts:141-162` 的 `assertOwnerBoundModelSlot` 只交给声明它的 owner。
2. 可用性事实（Wiki 消费槽 `image-understanding-slot.ts:11-30`）只需布尔值：新增
   `PluginModelBindingStatus { isBound(key): boolean }`，配置键改名为 `topos.platform.model-binding-status`
   （换键而不是换形状，旧读者拿到 `undefined` 即 fail-closed）。`plugin.ts:34-37` 改读 `isBound`。
3. 删除 `PLUGIN_MODEL_BINDINGS_CONFIG_KEY`、`pluginModelBindingAccessOf`、`MaterializedPluginModelBindingSlots.legacy`；
   `materializePluginModelBindingSlots` 返回 `{ ownerBound, declared }`；Host `run-wiring.ts:352-368,378`、CLI
   `runtime-capabilities.ts:72-79`、`runtime-plugin-wiring.ts:11,27-35,88` 只注入 status。
   `AuxiliaryModelBindingAccess` 去掉 `extends PluginModelBindingAccess`（组合根内部不再需要 `resolve`）。
4. 改写 design §14.0 第一段（现文写着「从 `topos.platform.model-bindings` 解析 `ResolvedModelProfile + apiKey`」，
   与修法冲突）。

**Red→Green→Wire**：Red——acceptance 新增「插件 A 的 tool extension 在共享 config 中解析插件 B 的槽，得不到任何
apiKey」与「未登记 owner-bound 贡献的槽不进入任何可取密钥的面」；改写
`plugin-acceptance/test/package/memory-model-binding-access.test.ts:76`（现断言「共享口袋只能有 legacy facade」，
改为「共享口袋没有 `resolve`」）。Green 如上。Wire——Host/CLI 真实 catalog 下识图工具在绑定时出现、解绑时为零件、
Wiki 可用性随之翻转（`plugin-wiki`、`plugin-image-understanding` 既有用例改夹具）。
**变异**（§23.4 安全逻辑必做）：把 `resolve` 加回 status facade → 新 Red 用例应精确红 1 条；把
`assertOwnerBoundModelSlot` 改为 no-op → 跨 owner 用例应红。

### C2-1 Core 记忆词汇归零（依赖 B1 已删 v1 codec/fallback）

B1 落地后应看到：`replay.ts` 无 `memory.injected` 分支；`plugin-memory/src/events.ts:8-9,96-103`
（`LEGACY_MEMORY_INJECTED_EVENT`/`legacyMemoryInjectedReplayEntry`）、`plugin.ts:44-46` 的 legacy 事件登记与 manifest
`declares.events` 的 `{"id":"memory.injected"}` 已删；`acceptance/test/host/memory-event-replay-wire.test.ts` 已删或改写。
若 B1 漏了其中任何一项，C2-1 一并删，不留兼容。

C2-1 本身（**必须一个原子提交**，因为 `Record<ReplayEntryKind,…>` 与 `Record<SessionEventType,…>` 的穷举会让拆开的任一半编译红）：

- Core：删 §2.1 表前 6 行；`REPLAY_ENTRY_KINDS` 去 `'memory'`。
- `plugin-memory/src/types.ts:14,20`：改为本包定义 `MEMORY_SCOPES = ['run','session','workspace','user'] as const`；
  `events.ts:1` 去掉 core 的 Memory 类型 import。
- CLI `redact.ts:308` 删行。
- App `session-replay-view.ts`：删 `MemoryScope`、`memory` 标签、`MEMORY_SCOPE_LABELS`、`memoryDetail`、`contextEffect`、
  `BODY_KINDS` 中 `'memory'`、`case 'memory'`。
- 测试：Core `test/observability/replay.test.ts:60,78,319,815,987,1000`、`replay-entry-validation.test.ts:35`、
  `test/loop/scope.test.ts:58,249,262-269,493,526`（`MEMORY_SCOPES` 那条「唯一合法记忆导出」断言改为「零」）、
  `test/package/out-of-scope.test.ts:51-54`、`test/integration/session-replay.test.ts` 与两份 jsonl 夹具（v1 夹具若 B1
  已换成 v2 基线则只删 memory 行与期望 `main-at-12.json:47`）；App `session-replay-view.test.ts:18,86,101`、
  `replay-center.test.tsx:97`。Red 用例：Core 新增「包入口不导出任何记忆词汇」（扩 `scope.test.ts:508` 的空表断言）。

### C2-2 通用原语落地：回放 `other` 条目的 owner presentation（§4.1）

- Core `observability/types.ts:546-562` 加 `presentation?`；`replay-entry-validation.ts` 校验闭合形状。
- `plugin-memory/src/events.ts` 的 `memoryContextReplayEntry` 产出 `presentation`（label「记忆」、detail 即现
  `memoryContextDetail` 的两句、body 为记录正文拼接）；文案从 App 原样搬入，**措辞不变**。
- App `session-replay-view.ts:312-357,360-363,525-529,545-555` 改为通用：`label = presentation?.label ?? 通用`，
  `detail/body` 同理；删掉全部 `topos.memory.context` 分支与 `MemoryContextEntry` 类型。
- Trajectory `other-entry-projection.ts:36,115` 同提交改读 presentation（§2.6）。
- 测试：App `session-replay-view.test.ts:176` 那条「记忆快照渐进披露」改为合成 owner presentation 的通用用例；
  acceptance `host/session-replay-rpc.test.ts:398` 那条真实 Wire 断言 presentation 来源是 owner 且 owner 撤销后降级为通用条目。

### C2-3 拦截器座次中性化（§4.4；若 C1 已做，此提交只剩 Memory 两处引用）

- Core `interceptors.ts:119-140` 键名改为阶段名；`language-reminder.ts:75` 跟改；注释 `:88-115,161,267` 去掉能力名。
- `plugin-memory/src/register.ts:98,103` 改用 `inject`/`post-step`。
- 测试：Core `test/composition/interceptor-order.test.ts:138-202`、Context `test/interceptor-seating.test.ts:92-108`、
  Subagent `test/agent-extension-wiring.test.ts:109` 跟改。

### C2-4 用户/工作区数据目录通用化（§4.3）

- Core `scope/home.ts`：删 `memoryDir`/`memory`，加 `dataDir(name)`；文档图（`:1-20`）删 `memory/` 两行。
- `plugin-memory/src/node/persistence.ts:30`、`node/control.ts:155-183`、`register.ts:130`、`runtime.ts:183`
  改调 `dataDir('memory')`。
- 测试：Core `test/scope/home.test.ts:72-95` 改为 `dataDir` 契约（含保留名与非法段拒绝）；plugin-memory 新增
  「`dataDir('memory')` 与旧 `memoryDir` 路径逐字节相同」的回归用例——**这条是用户数据不丢的唯一证据**。

### C2-5 工具入参摘要随 descriptor 声明（§4.2；与 C4/C5/C6/C7 共享原语）

- `plugin-contract/src/types.ts:188-198` descriptor v1 加 `subjectFields?`；manifest 校验；`plugin-runtime` 物化进
  `ToolUiPresentation`（`core/src/protocol/tool-presentation.ts:12-14`）与持久回执 `topos.presentation.materialized`。
- `plugin-memory/package.json` 四件工具声明：write `["title","key"]`、search `["query"]`、update `["id"]`、remove `["id"]`。
- App `tool-input.ts:167-175` 删四行，摘要读回执；`ToolNameLookup` 等其他分支归各自切片。
- 测试：acceptance `host/memory-presentation-wire.test.ts:108` 扩为「真实调用回执携带 summary，App 无点名表仍得摘要」；
  App 转录用例用合成 descriptor。

### C2-6 UX 初稿 + 设置分区放置原语（§4.5、§6）

先提交 `assets/ux-memory-settings-surface-v1.{html,png}`（亮/暗/390px/编辑弹窗/停用态）并写进 design §12.5.x
（S-MEMORY-01），再改 `plugin-contract/src/manifest.ts:229-238`（`settingsPlacement` 增 `'pane'`、新增
`settingsGroup`）、App `features/capabilities/data/plugin-catalog.ts:34,46,107-109`、`settings-nav.ts`（`SettingsPane`
开放为 `平台 pane | {surfaceId}`，分组表接受 catalog 注入）、`PluginCatalogPane.tsx:20-26`（排除 `'pane'`）。
测试：`settings-nav.test.ts` 改为「catalog 声明的 pane 进入指定平台分组；整组空时收起」，用合成 surface。

### C2-7 Memory 设置页迁入 owner 隔离 surface

- 新建 `plugin-memory/src/surface/{entry.tsx,data/memory-service.ts,ui/MemoryCenter.tsx,…}`、`surface/index.html`、
  `vite.surface.config.ts`（照抄 `plugin-wiki` 结构）；`package.json` 加 react/antd/@phosphor-icons/@topos/ui/
  @topos/plugin-ui-api 依赖、`build` 脚本与 `exports['./surface/*.js']`、manifest `declares.surfaces`
  `{id:"memory-settings", slot:"settings", layout:"panel", lifecycle:"runtime", settingsPlacement:"pane", settingsGroup:"model"}`。
- `memory-commands.ts` 的 DTO 校验与 `callPluginControl` 改为 surface `context.bridge` 的 control.call（与
  `plugin-wiki/src/surface/entry.tsx:7` 同路）；`AppModal`/`EmptyState`/`toneOfName` 改从 `@topos/ui/*.js` 取。
- 删 App `src/features/memory/**`、`AppSettings.tsx`/`settings-panel.ts`/`use-settings-ports.ts` 的 `memory` 端口、
  `settings-nav.ts` 的 `'memory'` pane 与「模型与记忆」硬编码标题（新标题按 UX 初稿）。
- 测试：`test/features/memory/**` 与 `test/integration/memory-settings.test.tsx` **搬进 plugin-memory**（behavior 不变，
  改 import 与 bridge 夹具）；acceptance 新增 surface Wire：真实 catalog 下设置页出现该 pane，list/create/remove/
  review/settings.update 经 surface session 落到 owner control；停用后 pane 撤下。

### C2-8 收尾与门禁

CLI `config.ts:44`；§2.1–2.3 注释；Host 测试改中性合成槽键（`acme.sample:embedding`）与合成插件夹具，
`control-desktop-rpc.test.ts:142-149` 的负向断言迁入 §7 门禁后删除；CLI `turn-budget`、`redact` 测试改合成名；
`plugin-acceptance/test/package/memory-app-package-ownership.test.ts` 扩为 §7 的统一领域字节门禁；台账行改「关闭」并附证据。

## 4. 缺的通用原语与最小设计

### 4.1 回放条目 owner presentation

```ts
// ReplayEntry 的 kind:'other' 分支追加
readonly presentation?: {
  readonly label: string;          // ≤ 16 字，面向用户
  readonly detail: string;         // 一行摘要，≤ 96 字（App 现 DETAIL_LIMIT）
  readonly body?: string;          // 可展开正文，仅来自已记录的 payload
};
```

只由 owner 的 `replayEntry` projector 从**已记录**载荷计算（观察面，不进模型请求，不违反「模型可见即已记录」）；
Core 只校验类型与长度，不解释内容；owner 不活动时缺席，App 退回通用「能力提供的记录」。v2 下属次版本新增可选字段。

### 4.2 工具入参摘要声明

descriptor v1 增 `subjectFields?: readonly string[]`（顶层输入字段名，按序取第一个非空字符串，平台统一截断与
JSON 安全化）。声明式而非 owner 回调：不需要在 App 侧执行插件代码，回执里持久化的是**结果字符串**，回放不依赖 owner
在线。需要查表（Work 的 `workTitle`）的切片另行扩展，不在 C2。

### 4.3 作用域数据目录

`UserPaths.dataDir(name)` / `WorkspacePaths.dataDir(name)` → `path.join(dir, name)`；`name` 经
`assertSafePathSegment` 且不得命中核心保留名（`profile.json`、`security`、`workspaces`、`files`、`teams`、`experts`、
`sessions`、`workspace.json`）。故意不加 `plugins/<key>/` 前缀：那会改变物理路径并要求一次数据搬迁，而 §23 的硬切
只撤销会话兼容，**用户记忆数据不在可丢范围内**。

### 4.4 拦截器中性座次

`RUN_INTERCEPTOR_ORDERS` 改为阶段名：`capture 10`、`history-trim 20`、`history-mask 25`、`inject-early 30`、
`inject 40`、`inject-late 50`、`language-reminder 55`、`estimate 60`、`post-step 70`。数值与跨包约束
（mask < inject < estimate）完全不变，只是 core 不再写出能力名。这是一次纯改名，**所有键必须一次改完**，不能 C 各片各改一半。

### 4.5 设置分区放置

`settingsPlacement: 'plugin' | 'diagnostics' | 'pane'`，`'pane'` 时必填
`settingsGroup: 'work-mode' | 'preferences' | 'model' | 'data-security'`（平台闭集）。App 用 surface 的 `title/icon`
生成导航项，右侧渲染通用 `PluginSurfaceHost`（`app/routing/PluginSurfaceHost.tsx:377`）。这是 design §12.2 已写明的
「settings（memory/MCP/theme/pet 等）」消费者形态与 `settings-index` 意图的最小落地；`settings-index` appAction 本身
全仓零实现，C2 不实现它。

**备选（零新原语）**：直接用既有 `settingsPlacement: 'plugin'`（`app-theme` 外观页的先例），记忆页进入插件目录详情弹窗。
代价是用户最常用的设置之一从一级导航消失。是否接受由 UX 初稿评审裁决；若接受，删掉 C2-6 的契约改动，只保留初稿。

## 5. 测试删改汇总

| 动作     | 用例                                                                                                                                                                                                    |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 删       | Core `memory` kind 的 replay/validation 用例；`out-of-scope`/`scope` 中为 `memory.injected`/`MEMORY_SCOPES` 预留的断言；App `MEMORY_SCOPE_LABELS` 断言；Host `control-desktop-rpc` 负向断言（并入门禁） |
| 由 B1 删 | Core v1 `memory.injected` 夹具行；CLI `replay.test.ts:387`；acceptance `memory-event-replay-wire`                                                                                                       |
| 搬       | App `test/features/memory/**`、`integration/memory-settings.test.tsx` → `plugin-memory/test/surface/**`                                                                                                 |
| 改中性   | Host `model*.test.ts`、CLI `redact`/`turn-budget`、Core `extension-events.test.ts:31-63` 的 `topos-memory.recalled`                                                                                     |
| 新增 Red | §3.0 两条安全用例；Core「入口零记忆词汇」；`dataDir` 契约与路径等价；replay presentation 通用渲染；descriptor summary 回执；surface Wire；§7 领域字节门禁                                               |
| 变异     | 仅 C2-0 安全逻辑与 §7 门禁（各改坏一处、记录红的条数、逐字节还原）；纯删除以删包构建为证据                                                                                                              |

## 6. 界面与 UX 初稿

- **需要 UX 初稿（S-MEMORY-01）**，理由：(1) 设置导航分组标题「模型与记忆」必须改（App 不能再写「记忆」）；
  (2) 编辑/审阅弹窗从全窗 `AppModal` 变为隔离 iframe 内的覆盖层，覆盖范围与焦点归还路径改变；(3) 插件停用时
  该 pane 消失（现状是端口在就显示、调用失败）。按 `control/rules/ux-design-workflow.md` 先进 design 再实现，按
  `control/rules/ux-design-principles.md` 画亮/暗、390px、停用/加载失败、减少动态效果。
- 回放页（C2-2）、转录摘要（C2-5）：文案、顺序、截断规则原样搬到 owner，**前后截图等价**，不需初稿；PR 附前后截图。

## 7. 关闭判据与验证命令

四件判据（§23.4）对应：

1. 平台五包静态引用为零（领域字节，不只包名）：
   ```sh
   rg -n "memory\.injected|topos\.memory|memory_(write|search|update|remove)|MEMORY_SCOPES|MemoryScope|MemoryInjectedEvent|memoryDir|paths\.memory|memory-(injection|organizer)|TOPOS_MEMORY|features/memory|plugin-memory|kind: 'memory'" \
     packages/topos-{core,host,app,cli}/{src,test} packages/topos-desktop/{src,src-tauri/src,test}
   ```
   期望零命中；把这组模式固化进 `plugin-acceptance/test/package/memory-platform-domain-bytes.test.ts`（复用
   `memory-app-package-ownership.test.ts` 的扫描器，五包合一），并做变异：在 App 源码加回一个 `'topos.memory.context'`
   字面量，门禁应精确红 1 条。
2. 删包后全仓构建：在一次性 worktree 中 `git rm -r packages/topos-plugin-memory`，从
   `distribution/topos-plugin-bundles.json:31,119` 与 acceptance 的 Memory 用例/alias（`tsconfig.json:21,57`、
   `vitest.config.ts:27,102`）移除，然后 `pnpm install --offline && pnpm -r typecheck && pnpm -r build`。
   **前置**：C1 已去掉 `plugin-context` 对 Memory 的 devDependency。
3. 空 catalog：`pnpm --filter @topos/plugin-acceptance test -- test/empty-catalog.test.ts`。
4. owner 行为：`pnpm --filter @topos/plugin-memory test && pnpm --filter @topos/plugin-memory build`；
   `pnpm --filter @topos/plugin-acceptance test -- test/host/memory test/cli/memory test/package/memory test/host/session-replay-rpc.test.ts`。

各子提交局部验证：`pnpm --filter @topos/core test -- test/observability test/scope test/loop/scope.test.ts test/package test/composition/interceptor-order.test.ts`；
`pnpm --filter @topos/app test -- test/features/diagnostics test/app/composition test/integration/settings-frame.test.tsx test/integration/replay-center.test.tsx`；
`pnpm --filter @topos/cli test -- test/report test/commands/turn-budget.test.ts`；
`pnpm --filter @topos/host test -- test/model.test.ts test/model-channel-rpc.test.ts test/control-desktop-rpc.test.ts`；
`pnpm --filter @topos/plugin-node-api test && pnpm --filter @topos/plugin-runtime test -- model-binding`；
`pnpm --filter @topos/plugin-image-understanding test && pnpm --filter @topos/plugin-wiki test`；
`pnpm --filter @topos/plugin-trajectory test`；每个改动包再跑 `pnpm --filter <pkg> typecheck` 与 `lint`。

## 8. 风险

- **用户数据路径**：C2-4 若写成 `plugins/<key>` 或拼错段名，现有记忆在升级后「消失」且无报错。路径等价用例是硬门槛。
- **iframe 内弹窗**：`AppModal` 在 sandbox iframe 内只能覆盖 surface 区域；长表单在 390px 下可能被设置容器裁切。
  UX 初稿必须画这一帧。
- **安全修复的行为面**：识图工具从「每轮读 config」变为 owner-bound `create(bound)`；若 CLI 某条路径没把
  `ownerModelBindings` 递进 materializer（`runtime-capabilities.ts:165-167` 是可选的），识图工具会**静默消失**。
  Wire 用例要分别穿 Host 与 CLI。
- **穷举类型连锁**：C2-1 拆提交必红；也意味着它会与改同一组 `Record` 的 C4/C5 产生 rebase 冲突（§9）。
- **台账失真**：§1 第 1 条说明台账对 Host 的描述已过期；若实施代理照台账去「删 Host 的 repository/coordinator」，
  会浪费一轮并可能误删通用的 `presentation-recovery` 协调器。
- **停用语义变化**：surface `lifecycle: runtime` 使停用后设置页消失；此前 App 会显示页面再报错。属预期改进，但要写进 UX 初稿。

## 9. 与其它切片的冲突

| 切片                            | 冲突点                                                                                                               | 处理                                                                                             |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| B1                              | `replay.ts` canonical fallback、`plugin-memory/events.ts` legacy、v1 夹具、`@topos/ui` 工具点名表、`version.ts` 注释 | C2-1 在 B1 之后；B1 漏项由 C2-1 补删                                                             |
| A2                              | `AppSettings.tsx`/`PluginCatalogPane.tsx`/斜杠命令来源                                                               | C2-6/7 rebase 在 A2 之后                                                                         |
| A3                              | `kernel-plugin-contrib.ts` 删除                                                                                      | 无需 C2 处理                                                                                     |
| C1                              | `RUN_INTERCEPTOR_ORDERS` 改名（§4.4）；`plugin-context` 对 Memory 的 devDep 与 6 份测试                              | C1 先做全量改名并把跨包用例迁入 acceptance；否则 C2-3 做全量改名并通知 C1                        |
| C3/C4/C5/C6/C7                  | `REPLAY_ENTRY_KINDS`/`session-replay-view.ts`/`redact.ts` 的穷举表；`tool-input.ts#SUMMARIES`；§4.1/§4.2 原语        | 原语（C2-2 的类型部分、C2-5 的契约部分）单独提交并最先合，其余切片 rebase 复用；**禁止各片自造** |
| D1                              | `CAPABILITY_BLOCKS`/`host-capabilities`、acceptance alias 与包依赖收尾                                               | C2 只删 Memory 自身 alias；通用退役归 D1                                                         |
| image-understanding（已关闭行） | C2-0 改动其插件包                                                                                                    | 关闭行不回滚为「待迁出」；在台账行为证据里追加安全修复证据                                       |

## 10. token 预估修正

`tasks.md` §10.6 原估 3–5 亿，按原台账（含 Host 持久层/候选整理/设置迁移）估算。那三块已经完成，修正为 **2.5–4 亿**：

- C2-0 安全（含 Host/CLI Wire 与变异）：0.3–0.5 亿
- C2-1 Core 词汇归零（原子、跨四包、测试多）：0.3–0.5 亿
- C2-2 回放 presentation 原语 + Memory + Trajectory：0.3–0.5 亿
- C2-3/C2-4 座次改名与数据目录：0.2–0.4 亿
- C2-5 descriptor summary 原语 + Memory：0.3–0.5 亿
- C2-6 UX 初稿 + 放置原语：0.3–0.5 亿
- C2-7 设置页迁 surface（约 1100 行 UI/数据/测试搬迁 + 构建 + Wire）：0.6–1.0 亿
- C2-8 收尾与门禁：0.1–0.2 亿

若 UX 评审选 §4.5 备选（零新原语），C2-6 降到约 0.15 亿，总量下限约 2.3 亿。

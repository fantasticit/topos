# 硬切 G：C 组共享通用原语的去重、裁决与切分

> 基线：worktree `feat-plugin-hardcut-decisions`，HEAD `8f6079ab`，2026-10-07。只做合并设计，不改代码。
> 输入：`hardcut-c1-c3-c7.md`（P1–P8）、`hardcut-c2-memory.md`（§4.1–4.5）、`hardcut-c4-c5-work-subagent.md`
> （G0–G8，下称 W-Gx）、`hardcut-c6-team.md`（G1–G8，下称 T-Gx）、`hardcut-c8-external-agent.md`（①–⑤）、
> `hardcut-b1-protocol-v2.md`、`hardcut-a-kernel-track.md`。裁决优先级沿用 design §23 > §15 > 其余。
> 包简称：contract/runtime/node-api/ui-api = `@topos/plugin-{contract,runtime,node-api,ui-api}`。

## 0. 结论（先读）

1. 五份诊断共 **33 个原语编号**，去重为 **21 个统一原语**（U1–U21）：**12 个跨片共享进 G**，9 个单消费者留在本片（§1.2）。
2. **9 处设计冲突**已裁定（§2），最关键两条：拦截器座次**只改名、保留数字**（否决 P1，因其改变注入事件 seq 即模型可见字节）；
   工具摘要**声明式规格封进回执、平台纯函数从已记录入参计算**（否决 W-G7 realm 回调与 C2「回执存结果串」——回执在
   `tool.pending` 首帧发出、入参未到，`core/src/composition/agent.ts:371-381` 已核实）。
3. 事件命名必须用 `pluginKeyOf`（`plugin-contract/src/identity.ts:48`，产出 `p_<base64url>`）；C8 §6 的
   `plugin.topos_plugin_external_agent.*` 不可逆、可碰撞，**是错的**。
4. 切成 **G1–G5，合计 3.2–5.2 亿**；C7 整片折进 G2 当首个 Wire 消费者。C 组扣减约 2.3–4.0 亿（§5），G 净增约 0.9–1.2 亿。
5. 平台命名全部领域中性（§6）；C8 ③ 的 `correlation: {workItemId}` **改为 `correlation: {key}`**。

## 1. 统一原语合并表

### 1.1 进 G 的共享原语

| U   | 统一原语                             | 原编号                                                          | 落包                                  | 消费片                                                | 进哪片 |
| --- | ------------------------------------ | --------------------------------------------------------------- | ------------------------------------- | ----------------------------------------------------- | ------ |
| U1  | 插件事件命名                         | W-G0；C1 §4.1；T §9；C8-2                                       | contract（+core 前缀常量）            | C1 C2 C3 C4 C5 C6 C8                                  | G1     |
| U2  | 拦截器中性座次                       | P1；C2 §4.4；W-G6                                               | core（+5 个 owner 各 1–3 行）         | C1 C2 C3 C4 C5                                        | G1     |
| U3  | 作用域数据目录 `dataDir`             | C2 §4.3；T-R4                                                   | core                                  | C2（首 Wire）、C6（`paths.teams`）、C4（`<ws>/work`） | G1     |
| U4  | 工具调用摘要规格                     | P8；C2 §4.2；W-G7                                               | contract runtime core app（cli 可选） | C7（首 Wire）C2 C4 C5 C6                              | G2     |
| U5  | 回放条目 `presented`                 | P2；C2 §4.1；T-G8                                               | core runtime app trajectory           | C1 C2（首 Wire）C4 C5 C6                              | G2     |
| U6  | 带键描述符 + 命名空间帧渲染规则      | P5（key 半）；W-G1；T-G1（descriptor 半）；W-G8；P4             | core app cli                          | C1 C3 C4 C5 C6 C8                                     | G2     |
| U7  | 活动摘要 `activity`                  | W-G2                                                            | core app                              | C4 C5 C6                                              | G2     |
| U8  | control 在途排空账本                 | C8 ①                                                            | runtime node-api host cli             | 全部带 control 的插件（首 Wire：C8）                  | G3     |
| U9  | 后台服务 generation/revision         | C8 ②                                                            | host                                  | 全部后台服务（首 Wire：External profile-check）       | G3     |
| U10 | 插件间 control 调用                  | P6                                                              | runtime node-api host cli             | C3a C8-5（C8-4 可选）                                 | G3     |
| U11 | 派生会话身份 + 执行记录入口          | W-G3；W-G4；T-G5；C8 ⑤ 的 `hidden` 半（派生会话部分）           | core host app                         | C5（首 Wire）C6 C8                                    | G4     |
| U12 | 会话检视分区槽 + iframe topic 订阅桥 | T-G2；T-G3；C8 §11.1（topic）；C9 §2.4（`preferences.changed`） | contract ui-api app host              | C3c C4 C6 C8-6 C9                                     | G5     |

### 1.2 留在单一消费片的原语（不进 G）

| U   | 原语                                                                      | 原编号         | 留给             | 理由                                      |
| --- | ------------------------------------------------------------------------- | -------------- | ---------------- | ----------------------------------------- |
| U13 | composer addon `popover` 布局 + `surface.badge`                           | P3             | C1               | 唯一消费者                                |
| U14 | `files` 正文块                                                            | P5（files 半） | C3b              | C8-5 改走 U10 调 Artifact，不再自画文件块 |
| U15 | 通用文件来源 `fileSources`                                                | P7             | C3c              | 唯一消费者                                |
| U16 | 设置 `'pane'` 放置                                                        | C2 §4.5        | C2               | 硬切内唯一消费者；C2 自带零原语备选       |
| U17 | 事件计量 `metric`                                                         | W-G5           | C5               | `SubagentStats` 是唯一替换对象            |
| U18 | `uiPresentation.kind:'agent-events'` + `PluginSessionAccess.present()`    | C8 ③           | C8-2             | 唯一写入者；C6 只经 External 帧间接消费   |
| U19 | `session-input` 认领                                                      | C8 ④           | C8-3             | 唯一消费者                                |
| U20 | 会话展示 `reusable` + `session.submit` annotations；非派生会话的 `hidden` | C8 ⑤           | C8-3             | 派生会话的隐藏已由 U11 结构性给出         |
| U21 | 召唤 provider / 开放 `SummonRef`                                          | T-G4           | C6（或 A1 吸收） | 与 A1 同文件，归 A1/C6                    |

不是平台原语、不进 G：T-G6、T-G7（插件间槽契约，归双方 owner）；C2-0（安全修复，独立、可最先合）；C9 通用窗口能力（单消费者）。

### 1.3 最小 API（类型签名级）

**U1 插件事件命名**（contract `identity.ts`；core 只加一个前缀常量，core 不依赖 contract）

```ts
// @topos/plugin-contract
export function pluginEventType(pluginId: string, local: string): `plugin.${string}.${string}`;
//   = `plugin.${pluginKeyOf(pluginId)}.${local}`；local 限 [a-z0-9-]{1,48}（不含 '.'）
export function parsePluginEventType(
  type: string,
): { pluginKey: string; local: string } | undefined;
// @topos/core/protocol
export const PLUGIN_EVENT_PREFIX = 'plugin.';
export function isPluginEventType(type: string): boolean;
```

不复用 A3 将删除的 `kernel-plugin-contrib.ts:79` 的 `plugin.<sanitize>`。`extensionEventType`（`events.ts:556`）
保留给 core 自身测试，插件一律改用 `pluginEventType`；它是否最终删除归 D1。

**U2 拦截器中性座次**（core `composition/interceptors.ts:119-140`）

```ts
export const RUN_INTERCEPTOR_ORDERS = Object.freeze({
  'output-observe': 10,
  'output-transform': 20,
  'history-rewrite': 25,
  'inject-early': 30,
  inject: 40,
  'inject-late': 50,
  'language-reminder': 55,
  'request-observe': 60,
  'post-step': 70,
});
```

数值与跨包约束（rewrite < inject* < language-reminder；request 天然在 pre-step 之后）**逐个不变**。一个原子提交
同改 core（`interceptors.ts`、`language-reminder.ts:75`、注释）与五个 owner 的引用：`plugin-artifact/register.ts:156`、
`plugin-context/register.ts:163-171`、`plugin-work/runtime.ts:642`、`plugin-memory/register.ts:98,103`、
`plugin-subagent/runtime.ts:134`，以及三份座次用例。`PLUGIN_INTERCEPTOR_ORDER_RANGE` 不动。

**U3 作用域数据目录**（core `scope/home.ts`）

```ts
interface UserPaths {
  dataDir(name: string): string;
} // path.join(userDir, name)
interface WorkspacePaths {
  dataDir(name: string): string;
} // path.join(workspaceDir, name)
```

`name` 经 `assertSafePathSegment`，并拒绝 **core 自有**保留名（`profile.json`、`security`、`workspaces`、`files`、
`sessions`、`experts`、`workspace.json`）。**裁决**：C2 列表里的 `teams` 不是 core 自有名，不进保留表——它将被
C6 改为 `dataDir('teams')`；保留它等于把 Team 词汇写进 core。物理路径不加 `plugins/<key>/` 前缀（C2 理由成立：
§23 只撤销会话兼容，用户数据不在可丢范围）。G1 内删 `memoryDir`/`memory` 并改 Memory 四处调用（即 C2-4 整个提交）。

**U4 工具调用摘要规格**

```ts
// contract：manifest 工具 presentation descriptor v1
summary?: { readonly from: 'input'; readonly fields: readonly [string, ...string[]] } // 1–4 个顶层键
// core protocol/tool-presentation.ts
interface ToolUiPresentation { title; tone; icon; readonly summary?: ToolSummarySpec }   // 进 descriptorDigest
export function toolSubjectOf(spec: ToolSummarySpec, input: unknown, limit?: number): string | undefined;
//   取首个非空字符串字段，平台统一截断与单行化；App 与 CLI 共用这一个纯函数
```

runtime `agent-materialization.ts:66-75` `descriptorMatches` 把 `summary` 纳入比对。App
`tool-presentation-consumer.ts` 在回执带规格时用 `toolSubjectOf(spec, 已记录入参)`，优先于 `tool-input.ts` 的
`SUMMARIES`；两种帧序（回执先到 / 入参先到）都必须出摘要。需要查表的摘要（Work `work_update` 的标题）**超出
声明式能力**，由 C4 自己选择：要么不出摘要，要么 owner 发 U6 描述符。G2 不为它预留半成品。

**U5 回放条目 `presented`**（core `observability/types.ts`、`replay-entry-validation.ts`、`replay.ts`）

```ts
| (ReplayEntryBase & { readonly kind: 'presented'; readonly eventType: SessionEventType; readonly extType?: string;
    readonly owner: string /* pluginKey，平台由 U1 解析填写 */; readonly display: ExtensionDisplay /* 与转录同一闭集 */ })
```

来源优先级：**活动 owner 的 `replayEntry` 投影** → **事件上封存的 `uiPresentation.kind:'descriptor'`** → 现有 `other`。
第二级是本文新增的合并点：C1/C4/C5 都已决定写入时内联 descriptor，owner 停用后诊断页仍有结构化条目，无需在线投影器。
校验沿用 C2 上限（标题 ≤16 字、摘要 ≤96 字），`display` 走 `presentation.ts` 既有解码器。G2 只**新增** `presented`；
`memory`/`work`/`compaction-*`/`subagent-report`/`member-wakeup` 等领域 kind 的删除归各 C 片的原子提交。

**U6 带键描述符 + 命名空间帧渲染规则**（core `protocol/presentation.ts`；app transcript；cli `view/translate.ts`）

```ts
interface ExtensionDisplay { …; readonly key?: string; readonly absorbsToolCallId?: string;
                             readonly activity?: ExtensionActivity /* U7 */ }
interface DisplayItem { …; readonly mark?: 'done' | 'running' | 'blocked' | 'pending' | 'failed' }
```

规则（App 与 CLI 同一套，写进 design）：

1. 仅对 `isPluginEventType(type)` 的帧生效；owner = `parsePluginEventType(type).pluginKey`；
2. 同 `(owner, key)` **后到者整张替换先到者，位置取首帧**；会话事件与 agent 帧同规则（T-G1 的
   `presentationKey` 与本字段合并，不另设）；
3. `absorbsToolCallId` 只能隐藏**回执 owner 与本帧 owner 相同**的工具卡——否则插件 A 能藏掉插件 B 的调用，
   这是新安全闸；
4. 命名空间帧不带 `display` → App 只记 seq 不出行，CLI 有 `payload.message` 按 `payload.level` 打一行、否则静默；
5. 任何带 `display` 的扩展帧（不限命名空间，现网 `topos.work.job-settled` 即是）→ CLI 打 `title · summary · state`，
   `tone:'warn'` 升 warn 级；其余未知事件维持现状。

**不进 U6**：T-G1 第三条「Host 为实时帧签发 surface-instance handle」。App 今天只闭合 `descriptor`，Team 应先按
C6 §4 自己的方案「每帧发完整卡片快照」用描述符达成等价；若 C6-6 的截图比对证明描述符画不出 TeamBoard，
handle 签发归 C6 自己（风险预算见 §5）。

**U7 活动摘要**（同文件，随 U6 一提交）

```ts
interface ExtensionActivity {
  readonly kindLabel: string;
  readonly statusLabel?: string;
  readonly tone?: string;
  readonly progress?: { readonly done: number; readonly total: number };
}
```

App `active-dock.ts` 改为对「带 `activity` 的最新键控描述符」做通用投影，`DockItem.kind` 改不透明字符串。
`task`/`subagent`/`member` 三个分支的删除归 C4/C5/C6；依赖格 `DockDepends` 归 C6。

**U8 control 在途排空账本**（照 C8 §4.1 原样采纳，runtime 新文件 `plugin-invocation-ledger.ts`）

```ts
export interface PluginInvocationLedger {
  begin(record: OwnedPluginContribution): { readonly signal: AbortSignal; end(): void };
  dispose(): void;
}
export function createPluginInvocationLedger(
  registry: PluginContributionRegistry,
): PluginInvocationLedger;
// node-api：PluginControlContext / PluginCliCommandContext 增 readonly signal?: AbortSignal
// 错误码：PLUGIN_CONTROL_UNAVAILABLE（drain 后 begin）、PLUGIN_CONTROL_OUTCOME_UNKNOWN（abort 后迟到兑现）
```

不设第二个定时器，超时沿用 registry 既有 deadline → `disabled-with-leaks`。

**U9 后台服务 generation/revision**（照 C8 §4.2 采纳，host `plugin-background-services.ts`）：`ServiceKey =
id@version#generation/contributionId`、单调 `#revision`、串行 `#transition`、`reconcile` 现读 registry、三重比对后才安装。

**U10 插件间 control 调用**（P6；node-api 增量）

```ts
interface PluginPeerAccess {
  call<T = unknown>(
    targetPluginId: string,
    method: string,
    params?: JsonValue,
    options?: { signal?: AbortSignal },
  ): Promise<T>;
}
// PluginControlContext / 运行期贡献上下文增 readonly peers?: PluginPeerAccess
// 拒绝码：PLUGIN_PEER_UNDECLARED（不在 manifest dependencies/optionalDependencies）、
//         PLUGIN_PEER_UNAVAILABLE（目标非 active 或调用方 generation 已换代）
```

调用经目标侧的 U8 账本（目标 drain 时同样 abort），以调用方 generation 绑定；复用既有 control 贡献与 `dataScope`，
不新造 service 种类。**裁决**：C8 §3/§10 的「C3 定义 Artifact library slot、C8 消费」改为 C3a 暴露 Artifact control、
C8-5 经 U10 调用——方向是 consumer → provider 的推送，用「provider 消费贡献」的槽表达是倒置的。

**U11 派生会话身份 + 执行记录入口**（core `session/`、`protocol/presentation.ts`；host；app）

```ts
// @topos/core/session —— 唯一生成点，插件不得自拼
export function derivedSessionIdOf(parent: SessionId, pluginId: string, localId: string): SessionId;
export function parseDerivedSessionId(id: SessionId):
  { parentId: SessionId; ownerKey: string; localId: string } | undefined;
export const isDerivedSessionId: (id: SessionId) => boolean;
// ExtensionEvent 增封存字段
readonly derivedSessionId?: SessionId;   // 「本事件为该派生会话作证」，ownerKey 必须等于事件 owner
// DisplayBlock 第五种（现存的执行记录入口正是需要它的那张卡，满足 presentation.ts:69-74 的加块条件）
| { readonly kind: 'derived-session'; readonly sessionId: SessionId; readonly label: string }
```

记号为 `--d.<pluginKey>.<localId>`；`pluginKey` 不含 `.`（base64url），`localId` 限 `[A-Za-z0-9_]{1,64}`，按**最后一个**
记号解析以支持派生之派生；伪造嵌套与字符集外一律 `undefined`。Host `session.replay` 对派生 id 校验
`parse(id).parentId === 当前会话` 且 `ownerKey === 描述符 owner`；`session-list` 对派生 id 一律隐藏（覆盖 C8 ⑤ 的
派生半边）。core `observability` 的 `CHILD_ATTRIBUTIONS:'report'` → `'attested'`、`subagentId` → `localId`，
`inspect.ts`/`segments.ts` 改扫 `derivedSessionId`。App `SubagentLogView.tsx` 去 owner 化为 `DerivedSessionLogView`。

**U12 会话检视分区槽 + iframe topic 订阅桥**（contract manifest、ui-api、app `PluginSurfaceHost.tsx`、host topic）

```ts
// manifest surface：{ slot: 'conversation-inspector'; lifecycle: 'runtime'; order: number; visibleWhen: 'always' | 'when-active' }
// ui-api bridge 新增（PluginSurfaceHost 今天只有 catalog.read / plugin.call / surface.open）
subscribe(topic: string, onMessage: (m: { seq: number; payload: JsonValue }) => void, onResync: () => void): Disposer;
```

topic 必须 ∈ **本插件** manifest `topics`，经 MessagePort 推送；断线重连推一次 `resync`。iframe 高度复用既有 resize
通道。design §12.2 slot 清单须先写裁决。

## 2. 冲突裁定

| #   | 冲突                                                                                                               | 裁定                                                                               | 理由                                                                                                                                                                                                                                                                              |
| --- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K1  | 拦截器：P1 按 hook 分 stage、删数字、同 stage 按 `(pluginId,id)` 排序 vs C2/W-G6 只改名                            | **只改名，保数字**                                                                 | ① `RunInterceptor.attach` 一次挂多个 hook，只有一个 `order`（`event-interceptor-generation.ts:181,237`），P1 需重做贡献形状；② 30/40/50 三条注入在同一 stage 后按 pluginId 排，会改变注入事件的 seq 次序 → 模型可见字节与缓存前缀变化；③ 硬切只要求 core 不写能力名，不要求重设计 |
| K2  | 工具摘要：P8 声明式 vs C2 声明式但存结果串 vs W-G7 插件 realm `summarize()`                                        | **P8：规格封进回执，平台纯函数算**                                                 | 回执在 `tool.pending` 首帧发（入参未到），存结果串要改回执时序；realm 回调要求 App 执行插件代码，且回放依赖 owner 在线；规格 + 已记录入参在 owner 缺席时仍可重算                                                                                                                  |
| K3  | 回放条目：P2 新 kind `presented` vs C2 在 `other` 上挂 `presentation?` vs T-G8 新 kind `extension{label,fields}`   | **新 kind `presented`，载荷复用 `ExtensionDisplay`**                               | `other` 定义是「认不出」的逃生舱，owner 能解释的事件不是认不出；`label/detail/body` 与 `{label,fields}` 是第二、第三套展示词汇，`ExtensionDisplay` 已覆盖二者且已有解码器                                                                                                         |
| K4  | 实时键控：P5 `ExtensionDisplay.key` vs W-G1 `key`+`absorbsToolCallId`+`mark` vs T-G1 `presentationKey`+Host handle | **一个 `key` 字段 + W-G1 的另两项；handle 不进 G**                                 | 同一语义不立两个字段；handle 只服务 `surface-instance`，App 零消费者，且 Team 自己的首选方案是描述符快照                                                                                                                                                                          |
| K5  | Artifact 被调方向：C8「C3 定义 library slot」vs P6 `plugins.call`                                                  | **P6（U10）**                                                                      | 推送方向；槽的贡献方向是倒置的（§1.3 U10）                                                                                                                                                                                                                                        |
| K6  | 事件键：C8 `plugin.topos_plugin_external_agent` vs §15/W-G0 `pluginKeyOf`                                          | **`pluginKeyOf`**                                                                  | 下划线化不可逆、可碰撞（`a-b` 与 `a_b`），违反 §15                                                                                                                                                                                                                                |
| K7  | C8 ③ `correlation: {workItemId}`                                                                                   | **`correlation: {key: string}`**                                                   | 领域无关约束；平台不解释它，名字也不该替 Work 说话                                                                                                                                                                                                                                |
| K8  | `dataDir` 保留名含 `teams`（C2）vs C6 R4 迁 `paths.teams`                                                          | **保留表只列 core 自有名**                                                         | 见 U3                                                                                                                                                                                                                                                                             |
| K9  | C4「App 经 `@topos/plugin-work/wire` 过渡 import，等 C6 消掉」vs T-G2「tasks 模块是分区槽消费者」                  | **C4 自己把 tasks 模块迁到 U12**；`team-activity-data.ts` 的过渡 import 仍由 C6 消 | 否则 Work 行的关闭被 C6 整片绑住；C4 修正预估相应上调（§5）                                                                                                                                                                                                                       |

## 3. 前置片切分

### G1 契约词汇（core/contract 纯类型与纯函数 + 一次性改名）

- 内容：U1、U2、U3（含 C2-4 的 Memory 四处调用与「新旧路径逐字节相同」回归用例）。
- 依赖：**A3 之后**（A3 删 `kernel-plugin-contrib.ts`，与 `interceptors.ts` 注释、`scope/home.ts` 的
  `pluginsDir` 同文件）。与 B1 无硬依赖（B1 不碰 `identity.ts`、`interceptors.ts`、`home.ts`），可与 B1 并行。
- 文件冲突：A3（`home.ts`、`interceptors.ts` 文本级）；C1/C2/C4/C5 的座次引用由 G1 一次改完，后续片零改动。
- 变异：**U3 必做**（拒非法段/保留名；改坏判据 → 用例应红）；U1 解析往返与 U2 改名以 typecheck + 现有座次用例为证，不做变异。
- UX：无。
- 预估：**0.3–0.5 亿**。

### G2 展示与回放原语（core protocol/observability + App + CLI + trajectory）

- 内容：U4（Wire = **C7 整片**：Workflow 三工具声明 `summary`、删 `tool-input.ts:178-179`、`TOPOS_WORKFLOW`
  核对）、U5（Wire = Memory `topos.memory.context` 改产 `presented`，即 C2-2；trajectory
  `other-entry-projection.ts` 同提交）、U6 + U7（Wire = CLI 通用渲染消费现网已在写的 `extensionDisplayEvent`，
  如 Work `job-settled`；App 键控替换以 acceptance 合成插件穿真 Host 验证，首个生产键控生产者是 C4.4）。
- 依赖：**B1.4、B1.5 之后**（B1.4 删 `observability/replay.ts:283-322` 的 `legacyNativeEntryOf`，与 U5 同文件；
  B1.5 改 `@topos/ui` 工具表与 `ActiveDock.tsx:66-75`，与 U7 相邻）；依赖 G1（U1 的 owner 解析）。
- 文件冲突：B1（上述）；A2 无；后续 C1/C2/C4/C5/C6 在 `session-replay-view.ts`、`transcript-foreign.ts`、
  `active-dock.ts`、`translate.ts` 上 rebase 本片。
- 变异：U4 `descriptorMatches` 去掉 `summary` 比对 → 自报不一致应被拒的用例红；U6 `absorbsToolCallId` 的同 owner
  判据改为恒真 → 跨 owner 隐藏用例红；U5 `presented` 校验放过超长/非法 `display` → 校验用例红。
- UX：不需新初稿；U4 摘要、U5 诊断条目、U6 `mark`、U7 活动条均以**前后截图等价**为证（亮/暗；`mark` 五态）。
  任何像素级差异（`mark` 画不出 `TaskMark` 的转圈/惊叹号）即转为先出初稿。
- 预估：**1.2–1.9 亿**（U4+C7 0.4–0.6、U5+Memory/trajectory 0.3–0.5、U6/U7+CLI 0.5–0.8）。

### G3 运行期生命周期与跨插件调用（安全片）

- 内容：U8、U9、U10。Wire：Host `plugin-call-rpc.ts:165-192` 与 CLI `plugin-command.ts:61` 经 U8；External
  profile-check 后台服务经 U9 停用/启用两轮；U10 以 acceptance 合成依赖对穿真 Host，生产首消费者 C3a。
- 依赖：**A1 之后**（同改 `host.ts`、`control.ts`、`plugin-catalog-rpc.ts`）；与 G1/G2 无依赖，可并行。
- 文件冲突：A1（上述）；B1.3 改 runtime 的 `filesystem-host.ts`/`host-runtime.ts`，不同文件；C8-0a/0b 整体被本片吸收。
- 变异：**全部必做**——U8：删 `abort()`、删 `await settled`、删 `begin` 状态检查；U9：去掉 `revision === rev`、
  改回构造期快照；U10：放过未声明目标、放过已换代调用方、目标 drain 时不 abort。各记录红的条数并逐字节还原。
- UX：无界面布局变化；`OUTCOME_UNKNOWN` 的用户提示按 `control/rules/user-facing-copy.md` 三段式写，不需初稿。
- 预估：**0.6–1.0 亿**。

### G4 派生会话

- 内容：U11 全部；Wire = `plugin-subagent/src/session-id.ts` 与 Team `memberSessionIdOf` 同提交委托
  `derivedSessionIdOf`，Host `session-logs.ts:20-21,60-72,255-320` 改通用函数并删两处 owner import（即 C5.4 整体）；
  App `SubagentLogView` → `DerivedSessionLogView`（现有调用方不变）。
- 依赖：G1（`pluginKeyOf`/U1）、G2（`DisplayBlock` 同文件、App 正文块渲染器）；A1 无冲突（A1 不碰 `session-logs.ts`）。
- 文件冲突：C5/C6 的 Host 半边——本片就是它们的公共前缀，C5/C6 在其上开工。
- 变异：**必做**——`parse` 放过伪造嵌套记号；Host `session.replay` 去掉 parent 校验或 owner 校验；
  `derivedSessionId` 的 ownerKey 与事件 owner 不符仍被接收。
- UX：执行记录弹窗**前后截图等价**（loading/ready/failed × 亮/暗）。
- 风险：派生 id 格式变化令 B1 后、G4 前的开发期 v2 会话丢子会话（同 W §9），建议 v2 对外发布等 G4 合并后。
- 预估：**0.5–0.8 亿**。

### G5 会话检视分区槽与 topic 桥（界面片）

- 内容：U12。**先**写 design §12.2 slot 裁决与 §12.5 UX 初稿（分区加载中 / 崩溃 / 插件停用 / 390px / 减少动态效果），
  再改 contract 解析、ui-api `subscribe`、App 检视面板按 `order` 排列分区标题与 iframe、`PluginSurfaceHost` 转发 topic。
- 依赖：**A2 之后**（A2 改 App 插件管理面与 surface 宿主周边）；与 G1–G4 无硬依赖。
- Wire：生产首消费者是 C4 的 tasks 模块（K9）。**本片可与 C4 tasks 迁移同 PR 链合并**；若单独先合，必须有
  acceptance 合成插件穿真 Host + App 的分区与 topic 用例，并在 tasks 已知口子记一行「生产零插件贡献，C4 关闭」。
- 变异：**必做**——topic 归属判据放过他人 topic → 越权订阅用例红；`resync` 不发 → 断线用例红。
- UX：**需初稿**（新增可见态）；主体分区内容由各 owner 在自己的片里做前后截图等价。
- 预估：**0.6–1.0 亿**（含初稿）。

### 依赖顺序

```text
A3 ─> G1 ─┬─────────────> C2(其余) / C1 ...
B1.4/1.5 ─┴─> G2 ─> G4 ─> C5 ─> C6
A1 ──────────> G3 ─> C3a / C8
A2 ──────────> G5 ─> C4(tasks 分区) / C6-5 / C8-6 / C3c / C9
```

G1 与 G3 可并行开工；G2 等 B1；G4 等 G1+G2；G5 只等 A2。最长链：B1 → G2 → G4 → C5 → C6。

## 4. 与 A1 / B1 的边界复核

- **B1 保留、G 依赖**：工具展示回执、`appendStaged/completeStaged` 发布门、fork 内联 `modelProjection` 重基准、
  `UiPresentationV1` 与 `modelProjectionOf/uiPresentationOf`（B1 §3）。U4/U5/U11 的增量都落在这些保留面上。
- **B1 删除、G 不得补回**：`legacyNativeEntryOf`、回执索引、`compatDigest`、`@topos/ui` 插件工具表。U5 第二级来源
  读的是事件写入期封存的展示，**不是**按事件类型猜的 canonical fallback。B1 诊断不含 U1，由 G1 承担，B1 不扩范围。
- **A1**：G3 落在 A1 改过的 `control.ts`/`host.ts` 之上；`run-wiring.ts` 本 G 不碰（U8 包的是 `callPluginControl`）。

## 5. 各 C 片在 G 落地后的修正

只扣「该诊断估算里已计入、现由 G 承担」的部分，不重复扣。

| 片  | 原诊断修正值（亿）                  | G 后                       | 增减说明                                                                                                                    |
| --- | ----------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| C1  | 2.5–4                               | **1.8–2.9**                | 扣 P1（改为 G1 的纯改名）、P2、P4；保留 P3（U13）、事件改写、13 份 core 测试                                                |
| C2  | 2.5–4                               | **1.8–2.7**                | 扣 C2-2 原语与 Memory Wire、C2-3、C2-4 全部、C2-5 原语（只剩四件工具声明 `summary`）；C2-0/C2-1/C2-6/C2-7/C2-8 不变         |
| C3  | 7–12                                | **6.5–11.5**               | C3a 扣 P4、P6（U10）；C3b 保留 U14；C3c 保留 U15，资料库分区若改用 U12 不另扣（原估未计槽成本）                             |
| C4  | 2.5–4（不含 G）                     | **2.8–4.5（不含 G）**      | 原「G 1.5–2.5」整体由本文 G 取代；+0.3–0.5 为 K9 的 tasks 分区迁移；`work_update` 摘要按 U4 外的方式处理                    |
| C5  | 2–3.5（不含 G）                     | **1.9–3.3**                | C5.4 与执行记录视图去 owner 化移入 G4（−0.2–0.4）；W-G5 计量留给 C5（+0.1–0.2）                                             |
| C6  | 4.7–7.8（前提别片提供 G1–G3/G5/G8） | **4.7–7.8**；风险 +0.6–1.0 | 前提由 G2/G4/G5 兑现；若描述符画不出 TeamBoard，Host 实时 handle 由 C6 自建                                                 |
| C7  | 0.5–0.9                             | **≈0.1**                   | 并入 G2；只剩 ownership 门禁与 `TOPOS_WORKFLOW` 收尾                                                                        |
| C8  | 5–8.5                               | **4.6–7.9**                | 扣 C8-0a/0b（−0.35–0.6）；C8-0c、C8-2（U18）、C8-3（U19/U20）不变；C8-5 由「等 C3 slot」改为经 U10 调 C3a control，成本持平 |

合计：C 组扣减约 2.3–4.0 亿；G 新增 3.2–5.2 亿；对比 W 诊断已计入的「G 1.5–2.5」，净增约 0.9–1.2 亿——多出来的是
G3 安全片（原在 C8）与 G5 界面片（原被 C6 以「+2.1–3.5 若自建」计价）。

## 6. 领域中性自查

逐个核对新增平台符号：`pluginEventType`/`PLUGIN_EVENT_PREFIX`、座次键 `output-observe`…`post-step`、`dataDir` 与保留名表、
`ToolSummarySpec`/`toolSubjectOf`、`presented`、`ExtensionDisplay.key`/`absorbsToolCallId`/`activity`、`DisplayItem.mark`、
`PluginInvocationLedger`/`PluginPeerAccess`/`ServiceKey`、`derivedSessionIdOf`/`derived-session`/`'attested'`/`localId`、
`conversation-inspector`/`subscribe`、`correlation:{key}`——**均不含插件领域词**。被改掉的是：`memory-injection`、
`work-injection`、`subagent-inbox`、`context-*`、`spill`、`output-collector`、`memory-organizer` 七个座次键，
`memoryDir`/`paths.memory`，保留表里的 `teams`，`subagentId`、`'report'`，以及 C8 的 `workItemId`。
实施时对 G 改动的平台文件新增行跑 `rg -n "memory|work(Item)?|team|member|subagent|artifact|workflow|external"`，
命中只许是泛义词（InMemory、`workspace`），并进各片领域字节门禁。

## 7. 实施须知

- 每个 G 片首提交写 design 裁决小节（建议 §23.5「共享原语」，引 U/K 编号）；U4/U5/U6/U11/U12 是公共契约，先裁决后实现。
- 每片带至少一个生产 Wire（§3 已指定）；仅有 acceptance 合成覆盖的原语在 tasks 已知口子登记到期片。
- C 片实施前按 §1 把 P*/W-G*/T-G*/①–⑤ 映射到 U；**禁止在 C 片自造同义原语**，U 不够用时回本文追加。
- 「前后截图等价」只在像素与交互确实不变时成立，有差异即转先出 UX 初稿。

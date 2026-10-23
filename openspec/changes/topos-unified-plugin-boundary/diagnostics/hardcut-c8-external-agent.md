# 硬切 C8：External Agent 平台五包归零诊断

> 日期：2026-10-07 · worktree `feat-plugin-hardcut-decisions` @ `13681913`（叠在 PR #234 上）
>
> 裁决基线：design §23（最高优先级）、§13.1、tasks §10.12。只诊断，不改代码、不提交。
> 前置切片：A（删旧 `toposKernel` 轨）、B1（协议 v2、删 v1 codec / legacy v1 展示 fallback /
> CLI replay 兼容 / External 历史 replay / 历史 compat 物化）。下文凡标「**由 A/B1 删除**」者，C8 不设计迁移。

## 1. 结论

1. **Core 已归零**（按包名、事件名、DTO 字段扫均为 0），Core 内与成员执行相关的
   `protocol/member.ts:86` `MemberExecutionRuntime{kind:'local-cli'}` 属 Team（C6），不归 C8。
2. 真正的残留集中在 **Host 24 个文件 / 3257 行**（20 个直接 import owner）、**App 46 个 feature
   文件 / 6529 行 + 约 30 个 composition/conversation 文件**、**CLI 2 个 src 文件 + 遗留兼容轨
   一整套通用件**、**Desktop 1 条测试**、**Trajectory 1 张静态表**。
3. 硬切把原诊断（`external-agent-remaining-gap.md` EA-1…EA-5）里最重的两块直接砍掉：
   - EA-1「CLI 固定会话兼容胶囊」**不再保留兼容**：manifest 自己写着
     `legacyCliCompatibilities[0].removeIn: "2.0.0"`，与 v2 断代同期到期。整条
     legacy-cli-compatibility 机制（contract/runtime/node-api/CLI 四处，唯一消费者就是 External）删除，
     固定会话改为 owner 自己的子命令 `topos external-agent run`，复用**已经存在**的通用
     `PluginCliCommandContext.sessionHost/processRuns`；
   - EA-5 的历史 replay、`replay-frame`、v1 展示 fallback 全部**由 B1 删除**；剩下的只是「当前
     会话」的实时帧与重开会话的通用重放，用一个新的通用展示变体解决，无需任何 owner projector。
4. 缺的通用原语只有五个，均不带 owner 名：①control 在途排空（3.6）②background controller 的
   contribution generation/id + transition revision ③`uiPresentation` 的 `agent-events` 变体 +
   `PluginSessionAccess.present()` ④`session-input` 认领贡献（含队列所有权）⑤会话展示字段扩两项
   - `session.submit` 的 owner 附注。Team 成员委托与 Artifact 文件发布分别需要 **C6/C3 提供的
     owner slot**，C8 只做消费方。
5. 已知非阻塞问题（启动失败 + 附件清理失败时清理错误覆盖原始错误）根因已定位在 owner：
   `packages/topos-plugin-external-agent/src/node/task-process-control.ts:108-111`，修法见 §4.3。
6. Token 预估由 6–11 亿修正为 **5–8.5 亿**（§9）。

## 2. 残留清单（按扫描维度，不只包名）

扫描式：`hasExternalTasks|externalProject|externalInputSnapshot|ExternalSessionSelection|
ExternalHostFacade|external-agent\.runtime|topos\.external-agent|ExternalTask|ExternalScope|
ExternalRuntime|external-agent\.`，外加 `@topos/plugin-external-agent`、`TOPOS_EXTERNAL_AGENT`、
`local-cli`、`LOCAL_AGENT_LABELS`、`EXTERNAL_PROVIDER_ICONS`。

| 维度               | 平台位置（file:line）                                                                                                                                                                                                                                                                                              | 归属                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| 平台 capability 键 | host `plugin-data-scopes.ts:11,64` `'external-agent.runtime'`                                                                                                                                                                                                                                                      | C8-3/C8-7                      |
| 事件名             | host `external-presentation.ts:49`、`external-file-versions.ts:15`、`history-replay.ts:138`（`topos.external-agent.frame`）；`summon-log.ts:70`（`.binding`）；app `transcript-foreign.ts:127`（`.message`）；trajectory `other-entry-projection.ts:38-45`                                                         | C8-2/C8-4                      |
| 历史事件名         | app `transcript-model.ts:106`（`topos.external-agent.replay-frame`）                                                                                                                                                                                                                                               | **由 B1 删除**                 |
| RPC 参数           | host `control.ts:61,211` `session.create.engine`；`control.ts:62,403-405` `session.queue.*` 特判；`session-submit-rpc.ts:19` `externalProject`                                                                                                                                                                     | C8-3                           |
| Host DTO           | host `types.ts:43` `hasExternalTasks`、`:45` `engine`、`:95` `externalInputSnapshot`、`:101,:132` `externalProject`；`run-queue.ts:31-38`                                                                                                                                                                          | C8-3                           |
| Host 公共 API      | host `host.ts:10-14,360,435,598-619,869`                                                                                                                                                                                                                                                                           | C8-3                           |
| App DTO            | app `client-envelope.ts:79,302`、`queued-item.ts:32-67`、`sessions-parse.ts:25-47`、`session-commands.ts:15,32,48`、`model/session.ts:8,10`、`live-state.ts:255,377`、`app-flows.ts:43,198,217,376,392`、`new-task.ts:82-85`                                                                                       | C8-6                           |
| 配置键 / env       | cli `config.ts:46` `externalAgent: 'TOPOS_EXTERNAL_AGENT'`（与 manifest `capability.environmentKey` 重复，src 内零读取）                                                                                                                                                                                           | C8-1                           |
| 在线 projector     | host `history-replay.ts:25,115`、`presentation-recovery.ts:18,72`；cli `replay.ts:13,154`                                                                                                                                                                                                                          | C8-2（CLI 那处**由 B1 删除**） |
| 全局模型投影       | owner `runtime.ts:61` → `delivery.ts:38-45` `registerModelVisibleEvent`（进程全局、永不注销）                                                                                                                                                                                                                      | C8-2                           |
| 包依赖 / alias     | host `package.json:46`、`vitest.config.ts:27-33`；cli `package.json:48`、`vitest.config.ts:24-34`                                                                                                                                                                                                                  | C8-7                           |
| Desktop            | `topos-desktop/test/sidecar-bundle.test.ts:227`（从 owner 包取进程监督器）                                                                                                                                                                                                                                         | C8-7                           |
| 跨插件适配         | host `external-output-files.ts:3`、`external-file-versions.ts:1`、`external-file-references.ts:7`、`external-presentation.ts:1`（Artifact）；`member-external-delegate.ts:46`、`agent-delegate.ts:4-7,109`、`run-wiring-team.ts:24-32,165-175,298`、`summon-external-runtime.ts:47-48`、`summon.ts:71,729`（Team） | C8-4/C8-5                      |

## 3. 子切片总览与 DAG

| 片    | 内容                                                                    | 依赖                               | 可并行             |
| ----- | ----------------------------------------------------------------------- | ---------------------------------- | ------------------ |
| C8-0a | 通用 control 在途排空（3.6）                                            | A1 合入后                          | 与 0b/0c/1 并行    |
| C8-0b | background controller generation/revision                               | A1                                 | 同上               |
| C8-0c | owner 启动错误保真修复                                                  | 无                                 | 随时               |
| C8-1  | CLI：删 legacy-cli-compatibility 全轨、固定会话进 owner 子命令          | B1（replay.ts 同文件）             | 与 0x、2 并行      |
| C8-2  | 事件命名空间 + 封存模型投影 + `agent-events` 展示原语；删在线 projector | B1                                 | 与 1 并行          |
| C8-3  | Host session-input / queue / create / list 去领域化                     | C8-2                               | —                  |
| C8-4  | Team 成员委托与召唤改走 Team slot                                       | C8-3 + C6 提供 slot                | 与 C8-5、C8-6 并行 |
| C8-5  | 文件认领/发布改走 Artifact slot                                         | C8-2 + C3 提供 slot                | 与 C8-4、C8-6 并行 |
| C8-6  | App 影子实现 → owner surfaces（先出 UX 初稿）                           | 界面初稿可立即开工；删 DTO 需 C8-3 | 与 4/5 并行        |
| C8-7  | 删 facade/capability、依赖/alias、Desktop 测试、终验                    | 1–6 全部                           | 最后               |

```text
A1 ─┬─ C8-0a ─┐
    └─ C8-0b ─┤
C8-0c ────────┤
B1 ─┬─ C8-1 ──┤
    └─ C8-2 ── C8-3 ─┬─ C8-4 (+C6 slot) ─┐
         └──── C8-5 (+C3 slot) ───────────┤
UX 初稿 ── C8-6 (删 DTO 段等 C8-3) ───────┴─ C8-7
```

## 4. C8-0 通用原语与 owner 修复

### 4.1 C8-0a 通用 control 在途排空（tasks 3.6）

**现状**：`host/src/plugin-call-rpc.ts:165-192` `callPluginControl` 只在调用前后复验 generation
（`registeredControl:82-106`、`assertScopedControlActive:122-129`），不登记在途调用，`PluginControlContext`
（node-api `index.ts:509`）没有 `signal`。registry 已有带 deadline 的 `drain()` 与 `onDrain` 处理器、
超时即 `disabled-with-leaks`（plugin-runtime `contribution-registry.ts:192-232`，缺省 5s），topic broker
已用 `onDrain` 收订阅（host `plugin-topic-session.ts:179,501`）——**缺的只是 control 这一路的账本**。

**最小设计**（新文件 `packages/topos-plugin-runtime/src/plugin-invocation-ledger.ts`，Host 与 CLI 共用）：

```ts
export interface PluginInvocationLedger {
  /** generation 非 active 时同步抛 PLUGIN_CONTROL_UNAVAILABLE；否则登记并给出 signal。 */
  begin(record: OwnedPluginContribution): { readonly signal: AbortSignal; end(): void };
  dispose(): void; // 注销 onDrain
}
export function createPluginInvocationLedger(
  registry: PluginContributionRegistry,
): PluginInvocationLedger;
```

- 键 = `generationKey(plugin)`（id@version#generation），值 = `Set<{controller, settled: Promise<void>}>`；
- 构造时 `registry.onDrain(plugin => …)`：先 `abort(new PluginGenerationDrainingError)` 本 generation
  全部 controller，再 `await Promise.allSettled(settled)`。超时由 registry 既有 deadline 判 `disabled-with-leaks`，
  ledger 自己**不设第二个定时器**（避免两套截止时间）；
- `callPluginControl` 改为：`const t = ledger.begin(record)` → `handle({...ctx, signal: t.signal}, …)` →
  `finally t.end()`；若 handler 在 `signal.aborted` 之后才兑现，结果不回传，改抛
  `PLUGIN_CONTROL_OUTCOME_UNKNOWN`（变更类方法可能已提交，必须让调用方知道「结果未知」而非「失败」）；
- node-api `PluginControlContext` 增 `readonly signal?: AbortSignal`（可选，次版本增量）；
  CLI `plugin-command.ts:61` 同样经 ledger 包一次（`PluginCliCommandContext` 增同名字段）。
- 不变量：drain 开始后 `begin` 必拒；`end` 幂等；ledger 不知道任何方法名。

**测试**（plugin-runtime `test/plugin-invocation-ledger.test.ts`，host `test/plugin-call-drain.test.ts`）：
Red：①drain 时在途 handler 收到 abort ②handler 不理 abort → drain 结果 `disabled-with-leaks`
③drain 后新调用 `PLUGIN_CONTROL_UNAVAILABLE` ④abort 后迟到兑现 → `OUTCOME_UNKNOWN`。
Wire：真 Host + 合成插件 `plugin.call` 阻塞中执行 `plugin.catalog.set-enabled false`。
变异：删 `abort()`、删 `await settled`、删 `begin` 的 state 检查，各应精确红 1–2 条。

### 4.2 C8-0b background controller 的 generation 与 transition revision

**现状缺陷**（host `src/plugin-background-services.ts`）：

- `:263-272` `serviceRecordsOf` 在构造时**一次性**取 `list('background-service')`，`ServiceRecord`
  只有 `{plugin, contribution}`，无 contribution id；重新启用后的新 generation 永远起不来，反而会用
  旧 generation 的 `contribution` 对象 `start`；
- `:231-246` `setEnabledPluginIds` 不串行：两次并发调用交错；`:113-119` 启动兑现时只判
  `enabledPluginIds.has(plugin.id)`——停用→再启用期间旧那次 `start` 兑现会被当成新一次装上。

**最小设计**：

```ts
type ServiceKey = `${string}@${string}#${number}/${string}`; // id@version#generation/contributionId
interface ServiceSlot {
  readonly key: ServiceKey;
  readonly record: OwnedPluginContribution;
  readonly contribution: PluginBackgroundServiceContribution;
  revision: number; // 本槽最后一次被期望状态改写时的全局 revision
  handle?: PluginBackgroundServiceHandle;
  starting?: Promise<void>;
}
```

- 控制器持 `#revision`（单调递增）与 `#transition: Promise<void>`（串行链）。所有入口
  （`start`、`setEnabledPluginIds`、`registry.onActivate`、`registry.onDrain`、`close`）都只做
  `#transition = #transition.then(() => reconcile(++#revision))`；
- `reconcile(rev)`：从 registry **现读** `list('background-service')` 中 `generationState==='active'` 且启用的
  记录构造期望键集；多余槽逆序 `stop`；缺失槽 `startOne(slot, rev)`；
- `startOne` 兑现时三重比对：`!closed && slots.get(key) === slot && slot.revision === rev`，否则立即
  `closeHandle + closeProcessScope`（迟到实例绝不安装）；
- `onDrain(plugin)` 处理器返回「本 generation 全部槽 stop 完成」的 promise，纳入 registry deadline，
  泄漏即 `disabled-with-leaks`，与 4.1 同一判据；
- lease（`:180-201`）按 `ServiceKey` 记，不再按对象身份。

**测试**（扩 `packages/topos-host/test/plugin-background-services.test.ts`）：Red：①停用→启用期间
旧 start 迟到兑现，被关闭且不 retain ②换代（同 id 新 generation）后启动的是新 contribution 对象
③并发两次 `setEnabledPluginIds` 最终态等于后一次 ④drain 等待 stop、超时报 leaks。
变异：去掉 `revision === rev`、改回构造期快照，各应红。Wire：External 的 profile-check 后台服务
（owner `plugin.ts:78-82`）经真 Host 停用/启用两轮，进程监督器活跃子进程数回到 0。

### 4.3 C8-0c 启动失败时清理错误覆盖原始错误

根因：`packages/topos-plugin-external-agent/src/node/task-process-control.ts:108-111`

```ts
} catch (error) {
  await attachment.close();   // 若这里抛，原始 launch 错误丢失
  throw error;
}
```

修法（与 plugin-runtime `generation-invocation-guards.ts:81-88` 既有约定一致）：

```ts
} catch (error) {
  try {
    await attachment.close();
  } catch (cleanupError) {
    throw new AggregateError([error, cleanupError], '外部任务进程启动失败，且运行附件释放失败。', { cause: error });
  }
  throw error;
}
```

测试：`test/node/task-process-control.test.ts` 新增「launch 拒绝 E1 + close 拒绝 E2 → 拒因
`AggregateError`，`cause===E1`、`errors` 依序为 `[E1,E2]`」；「仅 launch 失败 → 原样 E1」。
变异：还原旧 catch 应红 1 条。其上游若有把 AggregateError 拍平成文案的地方，用
`activationFailureReason` 同款递归取因，不新造。

## 5. C8-1 CLI：删兼容轨、固定会话归 owner

| 文件                                                                                                      | 动作                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| cli `src/cli.ts:36,127-182,211-222`                                                                       | 删 `runLegacyCompatibility` 及调用；`runPluginCommand` 的上下文补 `sessionHost`（`createPluginSessionHost`）与 `processRuns`                                                                            |
| cli `src/commands/legacy-session-host.ts`                                                                 | 改名 `plugin-session-host.ts`、导出改名；逻辑不变（它本就是通用 REPL 适配）                                                                                                                             |
| cli `src/commands/plugin-command.ts:39,61`                                                                | 透传 `sessionHost/processRuns`，经 4.1 ledger                                                                                                                                                           |
| cli `src/commands/config.ts:46`                                                                           | 删 `externalAgent` 键（manifest `environmentKey` 已声明）                                                                                                                                               |
| cli `src/commands/replay.ts:13,154`                                                                       | **由 B1 删除**（v2 下无 owner projector；若 B1 未删，C8-1 一并删）                                                                                                                                      |
| contract `src/legacy-cli-compatibility.ts`、`manifest.ts:56,327-330`、`types.ts:210`                      | 删字段与解析                                                                                                                                                                                            |
| runtime `src/legacy-cli-compatibilities.ts`、`index.ts` 导出、`activation.ts` 注册                        | 删                                                                                                                                                                                                      |
| node-api `index.ts:327-338` `PluginLegacyCliCompatibilityContribution`                                    | 删；`cli-session.ts` 保留                                                                                                                                                                               |
| owner `package.json` `declares.legacyCliCompatibilities`、`exports["./legacy-run"]`；`plugin.ts:18,92-96` | 删                                                                                                                                                                                                      |
| owner `src/node/legacy-run.ts`（381 行）                                                                  | 迁为 `src/node/cli-run.ts`，由 `cli-command.ts` 的 `run` 子命令调用：`topos external-agent run --agent <id> --project <dir> [--session <id>] [--authorize-task]`；`--session` 自动识别 binding 归 owner |

测试：删 cli `test/commands/external-agent.test.ts`（93/138 行那两条改写为通用
「插件命令收到 sessionHost/processRuns」放 `test/plugin-cli-wire.test.ts`）；cli
`test/commands/external-{antigravity,gemini,renew,index-recovery,queue,cleanup,scope,tui}.test.*`
与 `test/fixtures/external-*.ts` **整体迁入 owner** `test/node/cli-run/*`，入口改为子命令；
plugin-runtime/contract 的 `legacy-cli-compatibilities.test.ts`、`manifest.test.ts` 相关段删除；
acceptance `test/package/external-agent-cli-ownership.test.ts` 改为「CLI 零 owner import + 零
`legacyCliCompat` 符号」。Red 先写 owner 子命令用例（旧入口不存在→红），Green 迁实现，Wire 用
acceptance cli 从真发行 catalog 跑 `topos external-agent run` 一轮。`topos run --agent x` 预期得到通用
「未知选项」，**不做**提示性兼容。无界面改动。

## 6. C8-2 事件与展示通用化（当前会话）

**原语 ③**：core `protocol/projection-materialization.ts:48` 的 `UiPresentationV1` 增一支
`{version:1, kind:'agent-events', events: readonly AgentEvent[], correlation?: {workItemId: string}}`
（v2 断代后新增，不需 compat；`correlation` 供 C6 团队卡归并成员执行帧，平台不解释）。
语义：平台把这些帧当普通 AgentEvent 渲染/重放，不知道来源插件；`modelProjection` 必须为 `{kind:'none'}`。
node-api `PluginSessionAccess`（`index.ts:419-425`）增
`present(sessionId, events, options?:{runId?:string}): Promise<void>`：Host 以 owner 命名空间
`plugin.<pluginKey>.presentation` 追加扩展事件（记录先于发送，守「模型可见即已记录」），再 `emitFrame`。

| 位置                                                                     | 动作                                                                                                                                                                                        |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| owner 事件名                                                             | `topos.external-agent.message/result/frame` → `plugin.topos_plugin_external_agent.{message,result}`，frame 改走 `present()`；manifest `declares.events` 同步                                |
| owner `delivery.ts:38-45`、`runtime.ts:61`                               | 删 `registerExternalProjection`；message/result 追加时内联封存 `modelProjection`（`{kind:'operation', …}` user 消息），projector 退为写入期纯函数                                           |
| core `session/replay.ts`                                                 | `replayEvents` 遇 `uiPresentation.kind==='agent-events'` 原生展开，取代 `projectExtension` 回调中的 owner 解释                                                                              |
| host `history-replay.ts:25,115,129-142`                                  | 删 owner import 与 `projectExtension`；`compactExternalPending` → 通用 `compactPresentationPending`（判据 `uiPresentation.kind==='agent-events'`），`pending-compaction.ts` 注释去 owner 名 |
| host `presentation-recovery.ts:18,72`                                    | 同上删 projector；**当前会话恢复**（进程重启后 attach 到仍在跑的任务）= 通用重放已落盘帧 + owner lifecycle 恢复任务后继续 `present()`；**历史 replay 由 B1 删除**                           |
| host `external-presentation.ts`（106 行）                                | 迁 owner（`src/node/presentation.ts`），经 `present()`；Artifact 那半见 C8-5                                                                                                                |
| trajectory `src/model/other-entry-projection.ts:38-45`                   | 删两项静态表；`agent-events` 帧走通用路径，未知扩展落 `扩展消息` 兜底                                                                                                                       |
| app `transcript-foreign.ts:24,127-128`、`transcript-external-message.ts` | 删；帧作为普通 AgentEvent 进 transcript                                                                                                                                                     |
| app `transcript-model.ts:106`                                            | **由 B1 删除**                                                                                                                                                                              |

测试：core 新增 `test/session/replay-agent-events.test.ts`（展开、`modelProjection` 非 none 拒收）；
host 删 `external-replay-performance`、`external-recovery`、`external-thinking-live`、`external-presentation`
用例中依赖 projector 的段，改写为通用 `test/plugin-session-present.test.ts`（空 catalog 不出帧；合成插件
`present` 后重开会话帧一致；撤销后既有帧仍可重放）；owner 侧新增「message/result 封存投影」「无全局注册」
（断言 `modelVisibleKeys()` 不含 owner 键）。变异：去掉 `present` 的先写后发顺序、去掉 replay 展开分支，各应红。
无新界面（渲染沿用现有 AgentEvent）。

## 7. C8-3 Host 会话输入、队列、创建与列表

**原语 ④ `session-input`**（node-api 新贡献种类，plugin-runtime `session-inputs.ts` 物化）：

```ts
interface PluginSessionInputContribution {
  claim(ctx: {
    session: { sessionId; workspaceId };
    input: { id; text; at; annotation?: JsonObject };
    fromQueue: boolean;
    signal: AbortSignal;
  }): Promise<'unclaimed' | { claimed: true }>;
  queue?: {
    list(session): Promise<readonly QueuedItem[]>;
    act(session, action, params): Promise<void>;
  };
}
```

平台只做：幂等（`input-idempotency.ts` 的 `submitOnce` 保留）→ 按注册序问 claim，**至多一个**认领，多认领
抛 `DUPLICATE_SESSION_INPUT_CLAIM` → 未认领交主模型。认领者若声明 `queue`，Host `session.queue.*`
按「本会话最后认领者」转发，Host 不再镜像。**原语 ⑤**：`PluginSessionPresentation`（contract
`types.ts:229-234`）增 `hidden?: true`（派生会话不进列表）与 `reusable?: false`（不当空白会话复用）；
`session.submit` 增 `annotations?: {[pluginId]: JsonObject}`（只交给该 pluginId 的 claim，Host 不读内容），
取代 `externalProject`。

| 文件                                                                                                                                                                                                                                                          | 动作                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| host `input-idempotency.ts:4,8,11,73-76,103-128`                                                                                                                                                                                                              | 删 `@` 解析与 binding 读取；`externalProject`→`annotations`                                                   |
| host `host.ts:10-14,360,435,598-619,869`                                                                                                                                                                                                                      | 删 engine 参数与 `configureExternalSession/withSessionEngine`；`dispatchInput` 首句改通用 `claimSessionInput` |
| host `control.ts:61-62,211,403-405`                                                                                                                                                                                                                           | 删 `engine` 与 queue 特判；会话建好后 App 调 owner 已有 `external-agent.binding` control                      |
| host `session-submit-rpc.ts:19`、`run-queue.ts:31-38`、`types.ts:43,45,95-101,132`                                                                                                                                                                            | 删字段，改 `annotations`/`presentation`                                                                       |
| host `session-list.ts:7-9,16-26,81-95`                                                                                                                                                                                                                        | 删 facade 读取；`hidden` 由通用 `withPluginSessionPresentation`（`plugin-session-presentation.ts`）给出       |
| host `external-agent-{session,queue,rpc,scope}.ts`、`external-conversation{,-input}.ts`、`external-input-references.ts`、`external-file-references.ts`、`external-file-notice.ts`、`external-handoff-approval.ts`、`external-file-scope.ts`（合计约 1450 行） | 迁 owner `src/node/session-input/*`；授权走既有 approval 通用访问                                             |
| host `run-wiring.ts:39,467`、`external-agent-wiring.ts`                                                                                                                                                                                                       | 删（owner `run` 贡献 `run-contribution.ts` 已提供同一配置口袋）                                               |
| owner                                                                                                                                                                                                                                                         | 新注册 `session-input`、`session-projection`（`hidden`/`reusable`/`title`）                                   |

测试：host 删 `external-agent-queue`、`external-queue-refresh`、`external-conversation*`、`external-agent-rpc`、
`external-stop-resume`、`external-handoff-{approval,bridge}`、`external-file-{scope,notice-wire}` 等 12 个
文件，行为迁 owner `test/node/session-input/*` 与 acceptance `test/host/external-session-input.wire.test.ts`；
host 新增通用 `test/session-input-claim.test.ts`（空 catalog 直达主模型、双认领拒、撤销后未认领、
annotation 只投给声明者）。变异：删「至多一个」检查、把 annotation 广播给所有插件，各应红。

## 8. C8-4 / C8-5 / C8-6 / C8-7

### C8-4 Team 成员委托与召唤（与 C6 强耦合）

- 需要 Team 提供 owner slot `@topos/plugin-team.member-runtimes`（**C6 定义**，即 `hardcut-c6-team.md`
  G7：`cardinality:'many'`，贡献 `{runtimeKind, probe(profile), run(task, signal) → MemberOutcome +
executionPresentationRef}`）；External 贡献 `local-cli`；召唤绑定由 Team 调 slot，Host 只剩通用 summon
  descriptor。成员执行帧（今 host `external-conversation.ts:294-340` 直写父转录）改为经 `present()` 写入并携带
  `workItemId` correlation，交 Team 并入团队卡——**C6-6 依赖这一点**，故 C8-2 的 `agent-events` 帧须预留
  `correlation?: {workItemId}` 字段。不新建 Work delegated-execution 槽（与 C6 二选一，取 C6 的 G7）。
- 删 host `member-external-delegate.ts`（177）、`summon-external-runtime.ts`（386，文案三段式随迁 owner）、
  `agent-delegate.ts:7,109` 的 external 分支、`run-wiring-team.ts:24-32,165-175,298`、`summon.ts:71,729`、
  `summon-log.ts:70`（`.binding` 事件名改读通用 `presentation`）。
- 测试：host `member-external-task`、`summon-external-runtime`、`agent-delegate` 中 external 段、
  `external-conversation-member-frame` 迁 acceptance（Team+External 双插件 Wire）；空 catalog 下 local-cli
  成员给出三段式「运行方式不可用」而非回落主模型。**若 C6 先落 slot，C8-4 只做消费；反之 C8-4 不得先在
  External 里定义 Team 接口。**

### C8-5 文件认领与资料库发布（与 C3 耦合）

- 需要 Artifact 提供 `@topos/plugin-artifact.library` slot（publish/supersede/versionsOf；**C3 定义**，当前
  `providedSlots: []`）。External 识别任务产物、阈值 16 MiB、去重；Artifact 负责版本事务。
- 删 host `external-output-files.ts`（89）、`external-file-versions.ts`（35）、`external-presentation.ts:1` 的
  Artifact import；迁 owner 并经 `consumedSlots` 声明。测试 host `external-files-live` 迁 acceptance 双插件
  Wire；单插件缺 Artifact 时任务照常、只少发布（明确降级，参照 `preview.seam`）。

### C8-6 App 影子实现 → owner surfaces（**必须先出 UX 初稿**）

- 新增 owner `surface/` + `vite.surface.config.ts`（照 `topos-plugin-mcp` 布局），manifest `surfaces`：
  `route`（任务中心 = `ExternalAgentCenter/ExternalTasks/WorkspaceMonitor/ExternalTaskDetails/HandoffHistory`）、
  `settings`（`AgentConversationSettings/ContextPolicyForm/IncrementalContextSetting`）、`composer-addon`
  （收件人 `@`/项目选择/`ExternalGrantRow`/`ExternalTurnActions`）、`transcript-card`（`ExternalTurnInfo`、
  `TaskFailure`、`ExternalDeliveredInput`、执行日志）。槽位均已存在于 contract `manifest.ts:83-90`。
- 删 app `src/features/external-agent/**`（46 文件/6529 行）、`app/composition/use-external-workflow.tsx`
  （196）、`AppComposerDock.tsx:2-18`、`AppSettings.tsx:69,81,143,285-286`、`WorkspaceRoutes.tsx:4,34`、
  `AppWorkspace.tsx:5,401-442,489-492,538-540,571-572,635`、`ConversationWorkspace.tsx:14,92-93,301-302`、
  `AppTranscript.tsx:11,26-38,162-163,357-358,456,490`、`AppComposer.tsx:25,275-292,411-412`、
  `ExternalGrantRow.tsx`+css、`model/composer/external-grant.ts`、`ComposerDock.tsx:205,277`、
  `RecipientOptions.tsx:6,34`、`shared/lib/local-agent-label.ts`、`shared/ui/provider-brand-icons.ts`（provider
  图标随 owner surface 走）、§2 表中 App DTO 各行；`member-turns.ts`/`transcript-member.ts`/`TeamMemberCard.tsx`
  中 External 查表段与 C6 协调后删。
- 「绑定会话整块替换输入框」（`ExternalComposer`）改为：通用输入框不变，composer-addon 声明
  `presentation.reusable=false` 并承载项目/收件人；**这是交互变化，UX 初稿必须画出绑定前/后两态与
  owner 停用时的降级态**（`control/rules/ux-design-workflow.md`、`ux-design-principles.md`）。
- 测试：app 44 个相关测试文件中，行为类迁 owner surface 测试（vitest + browser），composition 类改为
  「空 catalog 无外部入口」「动态 surface 出现/撤销」；acceptance
  `external-agent-app-package-ownership.test.ts` 升级为扫描 §2 全部符号。

### C8-7 收口

- 删 host `external-agent-runtime.ts`（185）、`legacy-external-process-scope.ts`（74）、
  `plugin-data-scopes.ts:11,64`；owner `plugin-lifecycle.ts:30-…` 的 `ExternalRuntimePlatformPort` 与
  `EXTERNAL_RUNTIME_PLATFORM_CAPABILITY`（owner 只用 standalone 分支）。
- 删 host `package.json:46`、`vitest.config.ts:27-33`；cli `package.json:48`、`vitest.config.ts:24-34`。
- desktop `test/sidecar-bundle.test.ts:225-240`：改从 `@topos/plugin-node-api/dist/node/index.js` 取
  `createNodeProcessSupervisor`（node-api `src/node/index.ts:1` 已导出），用例名去 owner；owner
  `src/node/supervisor.ts` 重导出删除。
- host/app/cli 剩余 `test/package/*`（`dependency-audit`、`user-facing-agent-copy`、`layer-boundaries`）删
  External 白名单条目。

## 9. 关闭判据与验证命令（design §23.4）

```bash
cd /Users/custw/Documents/code/topos-worktrees/<c8-worktree>
# 1 平台五包静态引用为零（src+test+配置）
rg -n -i -e '@topos/plugin-external-agent' -e 'external-agent' -e 'topos\.external-agent' \
  -e 'hasExternalTasks|externalProject|externalInputSnapshot|ExternalSessionSelection|ExternalHostFacade' \
  -e 'ExternalTask|ExternalScope|ExternalRuntime|TOPOS_EXTERNAL_AGENT|legacyCliCompat|LOCAL_AGENT_LABELS' \
  packages/topos-{core,host,app,cli,desktop} -g '!node_modules' -g '!dist' -g '!target'   # 期望 0 行
rg -n 'external-agent' packages/topos-plugin-trajectory/src                              # 期望 0 行
# 2 删包构建（临时 worktree 内）
rm -rf packages/topos-plugin-external-agent && node tools/<剔除 bundles 条目脚本> \
  && pnpm install --offline && pnpm -r typecheck && pnpm -r build
# 3 空 catalog
pnpm --filter @topos/plugin-acceptance exec vitest run test/empty-catalog.test.ts
# 4 owner 行为 + 跨插件 Wire
pnpm --filter @topos/plugin-external-agent test
pnpm --filter @topos/plugin-acceptance exec vitest run test/host test/cli test/package
# 新增门禁的变异检验：4.1/4.2/4.3/§7 各列出的变异逐一改坏→记红条数→逐字节还原（sha256 比对）
```

另：acceptance `platform-plugin-ownership.test.ts` 的 External 行由「白名单」改为「零」；台账一行改为
「关闭」须附上述四件输出。

## 10. 与其它切片的冲突

| 对方            | 冲突点                                                                                                                                                      | 处理                                                      |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| A1              | host `host.ts`、`plugin-data-scopes.ts`、`plugin-catalog-rpc.ts`（background 启停入口）                                                                     | C8-0b、C8-3 在 A1 合入后 rebase                           |
| B1              | cli `replay.ts`；host `history-replay.ts`/`presentation-recovery.ts`；app `transcript-model.ts:106`；core replay                                            | B1 先删历史半；C8-2 只加 `agent-events` 当前会话半        |
| C3 Artifact     | `library` slot 定义                                                                                                                                         | C3 定义、C8-5 消费；C3 未落前 C8-5 不开工                 |
| C6 Team         | `member-runtimes` slot；core `protocol/member.ts:86`；app `member-turns.ts`/`TeamMemberCard.tsx`；host `run-wiring-team.ts`/`agent-delegate.ts`/`summon.ts` | 同文件热点，C8-4 与 C6 串行，建议 C6 先                   |
| C4 Work         | owner 已消费 `@topos/plugin-work.executors`；C8 不改 Work                                                                                                   | 无                                                        |
| D1              | `CAPABILITY_BLOCKS`/`host-capabilities` 中 External 条目、App `PLUGIN_SURFACES`                                                                             | 留给 D1 统一退役，C8 不碰                                 |
| 进行中 worktree | `fix-external-agent-replay-order`、`fix-external-check-record-defaults`、`fix-external-preview-notice-dedupe`                                               | 前者被 B1/C8-2 吞没，建议关闭；后两者先合或并入 C8-3/C8-6 |

## 11. 风险

1. **C8-6 体量最大**：从同 realm React 改为 iframe surface，状态（任务列表、monitor topic 订阅）要经
   `plugin.call` 与 topic bridge 重建，性能与首帧要实测；不可把 `features/external-agent` 原样搬进 owner
   再经同 realm 挂回（那是 A2 要删的同 realm loader）。
2. `session-input` 认领发生在幂等之后、主模型之前——认领失败不可静默回落主模型（`summon-external-runtime`
   文件头的裁决：外部运行方式绝不悄悄退回主模型）；需要「已认领但失败」的明确终态。
3. 4.1 的 `OUTCOME_UNKNOWN` 会把 diff/merge 这类变更在停用瞬间的结果暴露成未知，App 需按三段式提示。
4. `agent-events` 帧不进模型；若 owner 误把需要模型可见的结论放进帧，会话将「看得到、模型不知道」——
   owner 测试须断言 result 走封存 `modelProjection` 而非帧。
5. 删 `--agent` 是用户可见的 CLI 破坏性变更，CLI README/帮助须同片更新。

## 12. Token 预估修正

| 片          | 估算（亿） | 依据                                                                              |
| ----------- | ---------- | --------------------------------------------------------------------------------- |
| C8-0a/0b/0c | 0.4–0.7    | 两个小原语 + 一处 catch，均有现成 registry drain 可复用                           |
| C8-1        | 0.3–0.5    | 纯删除 + 子命令迁移，CLI 测试 ~2100 行搬家                                        |
| C8-2        | 0.6–1.0    | 一个协议变体 + 三处重放改写；历史半已归 B1                                        |
| C8-3        | 1.0–1.6    | ~1450 行迁 owner + 新认领原语 + 12 个 Host 测试文件迁移                           |
| C8-4        | 0.4–0.8    | 依赖 C6 slot；~560 行                                                             |
| C8-5        | 0.2–0.4    | 依赖 C3 slot；~130 行                                                             |
| C8-6        | 1.8–3.0    | 6.5k 行 UI + 6.3k 行测试改为 surface，含 UX 初稿                                  |
| C8-7        | 0.2–0.4    | 删除与终验                                                                        |
| **合计**    | **5–8.5**  | 原 6–11：减去历史 replay/compat（归 B1）与 CLI 兼容胶囊；App surface 化仍是主成本 |

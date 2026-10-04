# Core 之后的 pre-push 阻塞簇诊断

> 诊断基线：`feat/unified-plugin-boundary`，`HEAD=93722a44`（2026-10-04）。本文只记录复现、根因与最小修复切片；没有修改实现、用例或 `tasks.md`。

## 1. 结论先行

当前共享树上，Host 全包的 8 个失败是**同一个确定性的释放顺序错误**；acceptance 全包原先报告的 16 个失败在本次基线上实际复现为 **14 个 test failure + 5 个 suite/hook error**，可归成五簇。它们不是 Core 当前 blocker 的同义重复：Core 修完以后，Host 的 external-agent 释放簇会立即成为下一道确定性 pre-push blocker；随后是 acceptance 的运行级扩展槽、能力依赖与目录投影错误。MCP connector 本身当前没有功能失败，四份 MCP 接线用例独立运行 10/10 通过；它在全包里暴露的是昂贵目录夹具与并发超时风险，不应被误修成 MCP 业务逻辑。

按最小且有依赖的顺序：

1. **P0：external-agent 先静默/结算，再关子作用域**（Host 8 个失败同根）。
2. **P0：把 run 级 slot access 真正写入最终 `AgentConfig`**（Host image/wiki 11 个失败同根，CLI 同一处有潜伏问题）。
3. **P0：能力集合按 manifest 依赖闭包裁决，并撤销 memory→work 的误依赖**（当前 1 个真实 capability 失败、2 个目录夹具 suite error 同根/相邻）。
4. **P1：修正 Host 命令表的 capability-key/plugin-id 集合串用；校正 CLI wiki 一次性夹具的双目录注入**。
5. **P1：去掉 CLI 对 `TOPOS_TEAM` 的布尔解释；最后治理 acceptance 全包的昂贵目录夹具并发超时**。

## 2. 复现口径

仓库要求 Node `>=22`，本机系统 Node 20 不可用；以下均直接使用工作区依赖和 bundled Node 24：

```bash
NODE24=/Users/custw/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node
VITEST=../../node_modules/.pnpm/vitest@2.1.9_@types+node@22.20.1_jsdom@26.1.0/node_modules/vitest/vitest.mjs

cd packages/topos-host
$NODE24 $VITEST run

cd ../topos-plugin-acceptance
$NODE24 $VITEST run
```

结果：

- `@topos/host`：245 files 中 241 通过、4 失败；1358 tests 中 1350 通过、8 失败。
- `@topos/plugin-acceptance`：50 files 中 41 通过、9 失败；321 tests 中 286 通过、14 失败、21 skipped。除此之外有 5 个 suite/hook error（其中若干 afterAll 是 beforeAll 失败后的二次噪声）。
- 单独 MCP 验证：

```bash
$NODE24 $VITEST run \
  test/host/mcp-control-wire.test.ts \
  test/host/mcp-run-preparation-wire.test.ts \
  test/host/mcp-derived-runtime-wire.test.ts \
  test/cli/mcp-command-wire.test.ts --reporter=verbose
```

四文件、十用例全部通过；总耗时 76.78s。故当前没有“MCP connector 功能失败”这一独立根因。

## 3. Host 8 失败：external-agent 在子作用域关闭后才结算任务

### 3.1 失败面

- `packages/topos-host/test/external-agent-queue.test.ts`：1
- `packages/topos-host/test/external-agent-rpc.test.ts`：1
- `packages/topos-host/test/external-conversation.test.ts`：1
- `packages/topos-host/test/summon-external-runtime.test.ts`：5

外层均为：

```text
AggregateError: 插件作用域释放失败。
OpenedScope.closeOnce(data-scopes.ts:526)
closeHostPluginDataScopes(plugin-data-scopes.ts:151)
closeExternalRuntime(external-agent-runtime.ts:42)
ToposHost.closeExternalAgents(host.ts:274)
```

展开聚合错误后，真正的内层原因是：

```text
ExternalScopeClosedError: 外部运行器工作区作用域已关闭。
runtime-lifecycle.ts:95 Object.open
service.ts:57
task-journal.ts:47 append
task-repository.ts:144 save
doc-exclusive.ts
task-lifecycle.ts:13 failInstruction
```

### 3.2 根因

`packages/topos-host/src/plugin-data-scopes.ts` 的 `closeHostPluginDataScopes` 先关全部 session，再关 workspace，最后关 user。external-agent 的 `packages/topos-plugin-external-agent/src/plugin-lifecycle.ts` 则把真正的 `runtime.close()` 放在 user scope 的 `close` 中；workspace scope 的 `close` 已先调用 `runtime.closeWorkspace(id)`，把该工作区标成 closed。

随后 user close 进入 `packages/topos-plugin-external-agent/src/node/host-runtime.ts` 的 `createExternalOwnedRuntime.close()`，`manager.dispose()` 会取消并结算仍在队列/运行中的任务。结算路径 `failInstruction → taskRepository.save → taskJournal.append → sessions.open` 仍需使用工作区/会话资源，但 workspace 已被前一步关闭，因而稳定抛出 `ExternalScopeClosedError`。

这解释了为什么只要测试退出时仍有 live/queued external task 就失败，而没有任务或任务已结算的测试通过。8 个失败不是 8 个修复点。

### 3.3 最小修复切片

不要在 `disposePendingSession`、`failInstruction` 或 journal 层吞掉 `ExternalScopeClosedError`；那会让“看起来关掉了”建立在丢失终态日志和未完成结算之上。

正确切片是把关闭拆成两个阶段：

1. 父级 external runtime **quiesce/drain**：停止接收新任务，取消/结算存量任务；此时 session/workspace 数据作用域仍可用。
2. 再按 run → session → workspace → user 释放插件数据作用域；user close 最终只释放已静默资源。

实现可由通用生命周期增加明确的 pre-close/drain 钩子，或由 Host 在 `closeHostPluginDataScopes` 之前调用插件所有的 quiesce 协议；不能恢复成 Host 直接拥有 external-agent 领域关闭逻辑。

Red 必须证明：活跃任务关闭时终态被持久化，且关闭不抛；只断言“不抛”无法杀死吞错实现。变异：删掉 quiesce 或把它移到 workspace close 之后，四文件应至少各红一条。

定向命令：

```bash
cd packages/topos-host
$NODE24 $VITEST run \
  test/external-agent-queue.test.ts \
  test/external-agent-rpc.test.ts \
  test/external-conversation.test.ts \
  test/summon-external-runtime.test.ts
```

## 4. acceptance 11 失败：run 级扩展槽被 process 级访问面遮蔽

### 4.1 失败面

- `test/host/image-wire.test.ts`：10/10。
- `test/host/wiki-wire.test.ts` 第一条“工具与提示词……”：1。

共同错误：

```text
PluginSlotScopeError:
扩展槽 @topos/plugin-wiki.image-understanding 属于 run 作用域，
不能从 process 作用域向下引用。
```

调用链为 `extension-slots.ts consumers` → `plugin-wiki/src/image-understanding-slot.ts` → `plugin-wiki/src/tools.ts wikiToolExtension` → `plugin-runtime/src/agent-contributions.ts` → core `createToolSuite/createAgent`。

### 4.2 根因

`@topos/plugin-wiki` 在 `packages/topos-plugin-wiki/src/plugin.ts` 把 `@topos/plugin-wiki.image-understanding` 声明为 `scope: 'run'`。Host 在 `packages/topos-host/src/run-driver.ts` 已正确打开 `dataRun`，并把 `dataRun.extensionSlots` 传给 `activatePluginRunContributions`。

但工具扩展稍后不是读取 attachment context，而是从最终 `AgentConfig.extensions[PLUGIN_EXTENSION_SLOTS_CONFIG_KEY]` 取访问面。该键早在 `packages/topos-host/src/run-wiring.ts` 中被写成 `createPluginExtensionSlotAccess(host.pluginContributions)`，即 process 访问面。`activatePluginRunContributions` 只把 run access 交给各 `attach`，没有替换 config 里的旧键；最终惰性求值工具扩展时仍拿到 process access。

CLI 的 `packages/topos-cli/src/commands/runtime-plugin-wiring.ts` 与 `runtime-run-body.ts` 是同一形态：先把 process access 放进 config，随后虽然把 `pluginDataRun.extensionSlots` 递给 attachment context，却没有覆盖 config 键。因此 Host 是已爆的 11 条，CLI 是同根潜伏点；两边应由 plugin-runtime 提供同一原子装配规则，避免各自再漏一次。

### 4.3 最小修复切片

在 run attachment 生效之前，把本轮 scoped slot access 原子写入最终 config；若插件 attachment 也试图占用同一平台键，应明确拒绝，不允许静默覆盖。关闭 run 后旧 lease 必须失效。

Red/Green/Wire：

- plugin-runtime 单测：process access 不能读 run slot；注入 run access 后可读；run close 后同一 lease 抛 closed/stale。
- Host acceptance：image/wiki 现有 11 条全绿。
- CLI 增加同一 run slot 的组合根验收，避免 Host 修好而 CLI 继续使用 process access。
- 变异：把 config 键换回 process access，Host image/wiki 与 CLI 新验收必须红。

命令：

```bash
cd packages/topos-plugin-acceptance
$NODE24 $VITEST run test/host/image-wire.test.ts test/host/wiki-wire.test.ts
```

## 5. capability dependency 与 memory fixture：一个裁决缺口叠加一个 manifest 回归

### 5.1 已复现的真实行为失败

`test/host/capability-wire.test.ts` 单独运行时，只有“停用工作项时依赖它的三块一并消失，而记忆与技能照旧”失败：

```text
插件 @topos/plugin-context 的数据作用域依赖无效：
PLUGIN_DEPENDENCY_MISSING (@topos/plugin-work)
```

`packages/topos-host/src/enabled-plugin-set.ts` 的 `resolveEnabledPlugins` 只把“能力键已启用”的目录项逐个映射为插件 id，没有按 manifest required dependency 计算可运行闭包。关掉 work 后，context/subagent/team/workflow 等依赖者仍被交给 `data-scopes.ts#pluginsFor`；后者正确地拒绝了非法集合。不能在 `pluginsFor` 放宽校验，应该在启用裁决层剔除被依赖项关闭的插件。

### 5.2 memory→work 是另一处更早的声明回归

当前 `packages/topos-plugin-memory/package.json` 把 `@topos/plugin-work` 声明成 required dependency，并消费 work executor slot。这与仓库总体架构明确的运行依赖集合 `{subagent, team, workflow, context} → work` 冲突，也与现有验收“work 关闭后 memory 照旧”冲突。

它同时造成：

- `test/migration/model-purpose-claims.test.ts` 的 beforeAll 只装 memory 时失败，afterAll 再因 `pluginHost` 未赋值产生二次错误。
- `test/host/session-replay-rpc.test.ts` 的 memory-only fixture 同样在目录依赖校验处失败，随后 9 条被 skip。

最小顺序：先确认 change 裁决没有明确把 memory 改为 work 的硬依赖；若没有（当前架构文本已经给出反证），撤销 manifest 的 required dependency，把仅用于 organizer 的 executor 消费做成 optional/能力存在时贡献。然后给 Host 的 enabled set 增加通用依赖闭包。fixture 不应机械加 work 来掩盖错误 manifest。

测试清理仍应单独加固：`afterAll` 对未成功初始化的 `pluginHost`/`home` 用可选释放，避免 beforeAll 根因被二次 TypeError 淹没；这不是功能修复。

定向命令：

```bash
$NODE24 $VITEST run \
  test/host/capability-wire.test.ts \
  test/migration/model-purpose-claims.test.ts \
  test/host/session-replay-rpc.test.ts
```

## 6. 两个集合/注入错误：Host wiki command 与 CLI wiki

### 6.1 Host app-action 是 capability key / plugin id 串用

`test/host/wiki-wire.test.ts` 第二条里 `command` 为 `undefined`。`packages/topos-host/src/plugin-command-rpc.ts` 已计算：

- `enabled`：能力键集合（例如 `wiki`）；
- `enabledPluginIds`：插件 id 集合（例如 `@topos/plugin-wiki`）。

但最终调用写成 `catalogSourcesOf(host, enabled)`，而 `catalogSourcesOf` 明确用 `record.plugin.id` 查询入参；因此所有标准目录 app-action 都会被过滤掉。这里应传 `enabledPluginIds`。这是独立于 run slot 的纯投影 bug。

Red：用 capability key 与 package id 不相等的插件（wiki 正好满足）守住命令出现/关闭同进同出。变异：改回 capability key 后该条必须红。

### 6.2 CLI wiki 当前存在可证实的“双目录”夹具分叉；是否为唯一首因须用单目录 Red 锁定

`test/cli/wiki-wire.test.ts` 单独稳定得到：第一条工具数组为 `[]`，第二条 app-action 通过。源码可证实该文件存在两份目录：一方面在 `beforeAll` 启动只含 wiki 的 `pluginHost`，并把它只注入自建 `createInProcessConnector`；另一方面 `runCli` 自己会再启动并把另一份（临时 home 下为空的）统一目录作为组合根的 `pluginContributions` 注入 dispatch。持续会话第二条绕过 `runCli`，直接把 wiki registry 交给 `openReplSession`，所以命令存在；一次性第一条经过 `runCli`，存在权威目录分叉。当前证据足以判定夹具不合法，但尚不足以断言它是工具数组为空的唯一原因。

下一步 Red 必须先让验收只存在一份权威目录：设置 `TOPOS_PLUGIN_CATALOG_ROOT=catalogRoot` 后走 `runCli` 的生产启动路径，或在更低层直接测显式 registry，但不能同时让 `runCli` 自启空目录又给 connector 塞第二份。若单目录后工具进入装配，CLI 将继续触发第 4 节所述 process/run slot access 缺口；若仍为空，再沿 `enabledCliPluginIds → materializeAgentContributions → pluginWiringOf` 记录 owner 集合，不能提前给 CLI 写 wiki 特判。

命令：

```bash
$NODE24 $VITEST run test/cli/wiki-wire.test.ts --reporter=verbose
```

## 7. CLI capability：`TOPOS_TEAM` 被错误当作布尔开关

`test/cli/capability-wiring.test.ts` 的结构性用例预期 `capabilityEnabled` 只用于 `externalAgent/subagent/work/workflow`，实际多出 `team`。生产点在 `packages/topos-cli/src/commands/runtime-capabilities.ts`：

```ts
const team = capabilityEnabled(env, ENV_KEYS.team)
  ? await teamSuiteOf(...)
  : undefined;
```

`TOPOS_TEAM` 的契约是团队名，不是 `0/false/off` 布尔门闩；当前写法会把名为 `0` 或 `off` 的团队静默解释为“不开团队”，与 CLI 帮助和测试注释都冲突。此处是实现回归，不应更新期望把 `team` 纳入布尔表。按“是否给出非空团队名”决定是否调用 `teamSuiteOf`，名称存在但找不到时继续抛 `TEAM_NOT_FOUND`。

## 8. MCP connector 与全包超时：功能绿，夹具吞吐量红

四份 MCP 接线文件单独运行 10/10 通过，其中 `mcp-control-wire` 的 connector slot 用例也通过。`catalog/full-activation.test.ts` 单独运行也通过，但耗时约 52.79s，其中测试/初始化约 48.41s，已经贴近 beforeAll 60s 上限。全 acceptance 以 `maxWorkers: 2` 并发时，以下 suite 的 beforeAll 会随机/稳定撞 60s：

- `test/catalog/full-activation.test.ts`
- `test/cli/skill-command-wire.test.ts`
- `test/host/capability-wire.test.ts`

后两者单独运行不会超时；capability 单跑只剩第 5 节真实依赖错误。`skill-command-wire`/若干 suite 的 afterAll 又在 beforeAll 未赋值后访问 `home.cleanup`/`pluginHost.revoke`，产生二次噪声。

因此“MCP connector fixture”应归入**完整目录 staging 重复、I/O/转译争用**，不是 connector 语义失败。最小治理顺序：

1. 先修上述确定性功能簇；否则优化夹具会把真正失败藏在更快的红里。
2. 让完整目录 staging 在文件间共享已构建只读 fixture，或把昂贵 catalog suite 单独串行；不要第一反应只把 60s 调大。
3. 若无法共享，至少将昂贵 suite 从 `maxWorkers: 2` 的争用路径隔离，并用独立耗时数据设 timeout。
4. 所有 afterAll 对部分初始化安全，保证只报告首因。

变异/验证：人为恢复每文件重复 staging 后，全包在既定资源预算下应能被性能门禁识别；功能 MCP 四文件必须保持 10/10，不要拿它们为夹具吞吐量背锅。

## 9. 与 Core blocker 的关系和 pre-push 顺序

这些簇与当前 Core interceptor/kernel contribution blocker 没有共同堆栈。Core 修复只会让 pre-push 继续走到它们，不会自然消除它们：

1. Core 用例通过后，Host 全包先稳定红 external-agent 8 条。
2. Host 生命周期修复后，acceptance 最先稳定红 image/wiki run-slot 11 条。
3. scoped slot 修复后，capability dependency、memory-only fixtures、Host command id 集合、CLI wiki/TEAM 依次显露。
4. 所有确定性功能红清零后，全 acceptance 仍可能因完整目录 staging 在 2 workers 下超过 60s 而阻塞；这是最后一个独立 blocker。

建议每片都执行“定向 Red → Green → 变异 → 还原 → 包全量”，最后才跑仓库 pre-push。包全量命令分别为：

```bash
cd packages/topos-host
$NODE24 $VITEST run

cd ../topos-plugin-acceptance
$NODE24 $VITEST run
```

共享热点与并行边界：

- `plugin-runtime/src/data-scopes.ts`、`agent-contributions.ts`、Host/CLI 的 plugin-data-scopes 是生命周期与 slot 两片的共享热点，不并行修改。
- Host `enabled-plugin-set.ts` 与 `plugin-command-rpc.ts` 都处理“启用集合”，可以同一代理顺序完成，避免再次混用 capability key 与 plugin id。
- CLI wiki fixture、CLI TEAM 语义、acceptance fixture 性能彼此文件域基本独立，可在前述通用运行时切片落定后并行。
- MCP 业务实现不在本轮修复范围；除非新的定向用例先红，不要动 `@topos/plugin-mcp`。

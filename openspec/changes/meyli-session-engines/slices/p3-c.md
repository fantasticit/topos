# P3-C 回执：Codex 原生审批请求 → 宿主审批卡

2026-12-01 · 实现代理 · 工作区 `codex-ux6-engine-p3c`（基于 P2-6，含 P3-A/B/D）。依据 `specs/engine/boundary.md`「P3 取舍」「文案批准」「自主推进授权」，`slices/p3-plan.md` §3.1、§3.3、§4、§5.2（P3-C 行），`slices/p2-6.md` §4（交给 P3-C 的接口），`slices/p3-d.md`（Claude 映射对照），`slices/copy-drafts-p1-p3.md` B 节（类别与原生字段）。未提交。**没有运行任何会调用 Codex 的命令**：全部用 `research/codex-schema`（codex-cli 0.171.0）与已有脱敏录制做回放与假进程测试；真实冒烟写成用例与命令，见 §7。只改插件 `@topos/plugin-external-agent`，平台零改动；没有新增界面元素与界面文字。路径相对仓库根，`plugin/` 指 `packages/topos-plugin-external-agent/`，`CS/` 指 `research/codex-schema/`。

## 0. 结论

- 越界询问档（`workspace-write` 非自动）且本轮带申请端口（只有本插件认领的引擎会话有）时，thread 配 `approvalPolicy: on-request` + `approvalsReviewer: user`，Codex 越界时发审批请求；常驻宿主的缺省处理器把它归一后经 P3-A 的 `askPermission` 出卡。其余情形（没有端口的召唤 / 成员 / 命令行、只读、自动、完全放行）照旧 `never` 或 `auto_review`，到达的审批请求一律按协议拒绝、不出卡。
- 答复只回单次范围：允许一次 → `{ decision: 'accept' }`；拒绝 / 取消 / 超时 / 不可用 → `{ decision: 'decline' }`（取消审批 = 拒绝本步、模型继续本轮）。永不发送 `cancel`、`acceptForSession`、`acceptWithExecpolicyAmendment`、`applyNetworkPolicyAmendment`。
- 撤回：`serverRequest/resolved` 或进程退役中止 `signal` → 申请随之撤回（平台以 cancelled 收卡）→ **不发答复**。同一代同一 id 只受理、只答复一次（P2-6 的宿主保证，本切片回放再锁一次）。
- 只能申请更大范围（扩权、带 `grantRoot` 的文件变更、`humanCommand`）、扩展服务征询、向用户提问：直接拒绝、不出卡。
- 放行后按 `item/completed` 的终态回报一次执行记录（`recordExecution`），与 P3-D 对称。

## 1. 改动

| 文件（`plugin/` 下）                                        | 内容                                                                                                                                                                                                               |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/providers/codex-permission.ts`（新）                   | 归一表 `codexPermissionRequest`、答复 `codexDecision`、缺省处理器 `codexServerRequests`（全路径必答或按撤回不答）、`CodexExecutions`（放行后按 `item/completed` 回报一次，进程代退役时丢弃）                       |
| `src/providers/permission-titles.ts`（新）                  | 已批准的五个类别标题，从 `claude-permission.ts` 抽出两款引擎共用（单一事实来源）                                                                                                                                   |
| `src/providers/claude-permission.ts`                        | 改为引用共用标题表，行为不变                                                                                                                                                                                       |
| `src/providers/codex-params.ts`                             | `codexAsksHost(turn)`（与 Claude 的 `claudeAsksHost` 同一判据）；越界询问档且能出卡时 `on-request` + `user`                                                                                                        |
| `src/providers/codex-host.ts`                               | `CodexServerRequest` 多一个 `cwd`（宿主启动目录，原生不带运行目录时兜底）；注释更新                                                                                                                                |
| `src/providers/codex-thread.ts`                             | 缺省处理器由「按协议拒绝」换成 `codexServerRequests(executions)`；只在 `codexAsksHost` 时把端口交给路由（自动档的询问留给 P3-E）；thread 通知先交 `CodexExecutions`，退役时丢弃未结的放行                          |
| `src/providers/json-rpc.ts`                                 | 扩展服务征询按 schema 回 `{ action: 'decline' }`（原先回「不支持的方法」错误）；每轮进程那条路同样受益                                                                                                             |
| `test/fixtures/engine/fake-codex-app-server.ts`             | 回放服务器：录制里客户端对服务端请求的答复行要等客户端也答了同一 id 才往下推；推送服务端请求前让一个事件循环 tick（真实录制里与前一条应答隔数秒，刻意制造交错，不是等待断言）。P2-6 两份回放不含这两类行，行为不变 |
| `test/fixtures/engine/codex-permission-recordings.ts`（新） | 六份录制的摘录（逐行照抄、注明行号），拼成回放；见 §4                                                                                                                                                              |
| `test/fixtures/engine/fake-permission-port.ts`（新）        | 假申请端口：记下申请，由用例结算；撤回时按平台契约以 cancelled 结算                                                                                                                                                |
| 测试（新）见 §3                                             |                                                                                                                                                                                                                    |

接线：`plugin-lifecycle` → `withSessionInputs` → `executeProvider` 按任务 `permissionFor` → `ProviderTurn.permission` → `createCodexAdapter` → `CodexHosts.run`（`codexAsksHost` 决定 thread 参数与是否交出端口）→ `CodexHost.serve`（核对代号、thread、当前轮次、一次性）→ 缺省处理器 `codexServerRequests` → `ProviderPermissionPort.ask` → `PluginSessionControl.askPermission`。桌面组合根 `node/host-runtime.ts` 用 `new CodexHosts({ supervisor, env })`，不传处理器，即走缺省映射。

## 2. 映射与字段出处（`CS/`，codex-cli 0.171.0）

| 原生                                                                                          | 归一 / 处理                                                                                                                   | 出处                                                                                                                                                   |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `item/commandExecution/requestApproval`，`kind` 缺省或 `command`，带 `networkApprovalContext` | 类别 `network`，`network.egress { host, protocol }`                                                                           | `ServerRequest.json`:1399；`CommandExecutionRequestApprovalParams.json` `kind`:452/缺省 :458、`networkApprovalContext`:461、`{host, protocol}`:386–393 |
| 同上，`command` 非空                                                                          | 类别 `command`，`command.exact { command, cwd: 原生 cwd ?? 宿主启动目录 }`（shell 与沙箱档由宿主填写）                        | `command`:422、`cwd`:433                                                                                                                               |
| 同上，`command` 为空                                                                          | 类别 `command`，`tool.side-effect { effect: 'process' }`                                                                      | `command`:422 允许 null                                                                                                                                |
| `kind: writeStdin`                                                                            | 类别 `command-input`，`tool.side-effect { effect: 'process' }`                                                                | 枚举 :214                                                                                                                                              |
| `kind: humanCommand` 或认不出的 kind                                                          | 直接 `decline`，不出卡（不声明 `requiredHumanApproval`）                                                                      | :218–219；`ClientRequest.json`:1444                                                                                                                    |
| `item/fileChange/requestApproval`，`grantRoot` 为 null / 缺省                                 | 类别 `file-write`，`tool.side-effect { effect: 'write' }`                                                                     | `ServerRequest.json`:1418；`FileChangeRequestApprovalParams.json` `grantRoot`:4                                                                        |
| 同上，`grantRoot` 是字符串（含空串）                                                          | 直接 `decline`，不出卡                                                                                                        | 同上                                                                                                                                                   |
| `item/permissions/requestApproval`                                                            | `{ permissions: {}, scope: 'turn' }`（什么都不授予），不出卡                                                                  | `ServerRequest.json`:1475；`PermissionsRequestApprovalResponse.json`:233/236/249                                                                       |
| `mcpServer/elicitation/request`                                                               | `{ action: 'decline' }`，不出卡                                                                                               | `ServerRequest.json`:1456；`McpServerElicitationRequestResponse.json` 枚举 :5、必填 :20                                                                |
| `item/tool/requestUserInput`                                                                  | 沿用原有「不支持的方法」错误（schema 没有拒绝值，答空答案等于替用户作答），不出卡                                             | `ServerRequest.json`:1437；`ToolRequestUserInputResponse.json`                                                                                         |
| 答复                                                                                          | `allowed-once` → `accept`；其余 → `decline`                                                                                   | `CommandExecutionRequestApprovalResponse.json` `accept`/`decline`（同文件 `cancel` 注明会中断回合）；`FileChangeRequestApprovalResponse.json` 同名     |
| 撤回                                                                                          | `serverRequest/resolved { requestId, threadId }` → 中止 `signal`，不答复                                                      | `ServerNotification.json`:3227–3236                                                                                                                    |
| 执行记录                                                                                      | `item/completed` 的 `commandExecution`（`status`、`exitCode`）/ `fileChange`（`status`）：`completed` 且退出码缺省或 0 为成功 | `v2/ItemCompletedNotification.json` `exitCode`:999、`CommandExecutionStatus`:324、`PatchApplyStatus`:706                                               |
| thread 参数                                                                                   | 越界询问档能出卡：`approvalPolicy: on-request`、`approvalsReviewer: user`                                                     | `v2/ThreadStartParams.json` `approvalPolicy`:236、`approvalsReviewer`:246，枚举 `AskForApproval`:16、`ApprovalsReviewer`:10                            |

`callId` = `${进程代}:${threadId}:${itemId}`，`approvalId` 非空时再接 `:${approvalId}`（同一 item 下多次回调，`approvalId`:418）。`toolName` 与 `tool.side-effect` 的 `tool` 都用已批标题（卡片目标行会显示 `tool`，不能放协议方法名）；`input` 是原生请求参数（冻结后进审计 `rawInput`）。

## 3. 用例（先红后绿）

| 文件（`plugin/test/` 下）                         | 条数 | 覆盖                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `providers/codex-permission.test.ts`（新）        | 31   | 归一：命令（带 / 不带运行目录、带回调标识）、网络、writeStdin、空命令、文件变更、六类不归一；答复：四种结局 × 两类方法逐字节、四类直接拒绝不调端口、提问回不支持、无端口 / 不归属 / 端口抛错一律 decline、撤回不回复；执行记录：成功 / 非零退出 / 只报一次、别的代与 thread 不算、未放行不记；常驻宿主：越界询问档 on-request + user 并出卡回 accept 与执行记录、无端口 / 自动 / 完全放行不出卡、重复 id 只申请一次、`serverRequest/resolved` 撤回、未知 thread 不出卡 |
| `providers/codex-permission-replay.test.ts`（新） | 6    | 录制回放：允许一次（两张卡、答复与录制逐字节相同、两条执行记录、`thread/start` 档位三项与录制相同）；拒绝（逐字节相同、无执行记录）；宿主取消回 decline 而非录制里的 cancel；重复只申请 / 答复一次；timeout、cancel 两份：停止本轮 → interrupted → resolved → 申请撤回、不回复                                                                                                                                                                                         |
| `engine/p3c-permission-wire.test.ts`（新）        | 2    | 任务管理器真实入口：组合根给端口时 on-request + user、出卡、回 accept；不给时 never、decline                                                                                                                                                                                                                                                                                                                                                                           |
| `smoke/p3c-codex-permission.smoke.test.ts`（新）  | 1    | 真实冒烟，缺省跳过，见 §7                                                                                                                                                                                                                                                                                                                                                                                                                                              |

TDD：`codex-permission.test.ts` 先跑为红（模块不存在）；实现后转绿。回放用例首次运行 6 条红，根因是回放服务器在 `turn/start` 应答的同一微任务里推送审批请求，客户端尚未记下轮次标识，宿主按「非当前轮次」拒绝——录制里两者隔约 10 秒；在夹具里给服务端请求让一个事件循环 tick 后转绿（夹具注释已写明）。不断言文案（标题只与 `APPROVED_PERMISSION_TITLES` 常量比较）；import 用 `@/` 与 `@test/`；等待只用 `vi.waitFor` 轮询，没有「睡 N 毫秒再断言」。

## 4. 录制摘录（照抄进 `test/fixtures/engine/codex-permission-recordings.ts`，插件测试不读 `openspec/`）

| 录制（`research/recordings/`）        | sha256 前缀 | 摘录行                                                          |
| ------------------------------------- | ----------- | --------------------------------------------------------------- |
| `codex-approval-1796131732324.jsonl`  | 8fc26fc5    | 共用握手 4、5、9、10、19；允许一次 7、74–76、78、87–89、91、175 |
| `codex-approval-1796131752644.jsonl`  | 6c9304d8    | 7、75–77、91–93、169                                            |
| `codex-approval-1796131772555.jsonl`  | 36d45d23    | 7、69–71、77                                                    |
| `codex-duplicate-1796131796554.jsonl` | 06f76982    | 8、74–77、174                                                   |
| `codex-timeout-1796131815889.jsonl`   | 39edb459    | 7、89、91、94、96、97                                           |
| `codex-cancel-1796131828401.jsonl`    | b523d1cf    | 8、72、74、77、79、80                                           |

六份录制的 thread / 轮次标识都是 `opaque-2` / `opaque-4`，所以握手共用一份。被脱敏的 `approvalPolicy`（长 10）与 `kind`（长 7）按 schema 枚举按长度唯一还原为 `on-request` / `command`。

## 5. 变异（改坏一处 → 跑 `codex-permission`、`codex-permission-replay`、`codex-host`、`codex-host-replay`、`p3c-permission-wire`、`p1e-permission-mapping` 共 72 条 → 用编辑工具逐字节还原，`shasum -c` 四个源文件 OK）

| #   | 改坏处                                                 | 对应计划 | 变红 | 哪些红                                                                                                          |
| --- | ------------------------------------------------------ | -------- | ---- | --------------------------------------------------------------------------------------------------------------- |
| M1  | 允许一次映射成 `acceptForSession`                      | M7       | 4/72 | 回放「允许一次」、答复表 allowed-once、宿主出卡回 accept、接线                                                  |
| M2  | 宿主取消映射成 `cancel`                                | D1       | 2/72 | 回放「宿主取消」、答复表 cancelled                                                                              |
| M3  | `humanCommand` 当普通命令出卡                          | —        | 2/72 | 归一不归一表、直接拒绝表（后者因申请无人作答等到 30 s 超时才红）                                                |
| M4  | 忽略 `grantRoot`                                       | D5       | 2/72 | 同上两张表（同样等到超时）                                                                                      |
| M5  | 不看档位，把端口交给所有轮次（自动档、完全放行也出卡） | —        | 2/72 | 宿主「自动档」「完全放行」                                                                                      |
| M6  | 越界询问档改回 `never`                                 | Wire     | 3/72 | 回放「允许一次」的 `thread/start` 比对、宿主越界询问档、接线                                                    |
| M7  | thread 通知不交 `CodexExecutions`                      | —        | 2/72 | 回放「允许一次」执行记录、宿主执行记录                                                                          |
| M8  | 处理器撤回后仍交回决定                                 | —        | 1/72 | 只有单元「撤回不回复」红。宿主 `serve` 自己也在中止后丢弃答复，所以回放层杀不死——两层防线，单元那层是区分力所在 |
| M9  | 宿主不处理 `serverRequest/resolved`                    | M9       | 4/72 | 宿主撤回两条、回放 timeout / cancel                                                                             |

计划里的 M8（once 结算器失效）与 M10（未知 thread 也发卡）属于 P2-6 宿主，P2-6 回执 §6 已做过变异；本切片的「重复」「未知 thread」用例对缺省处理器再锁一次，未重复做变异。

## 6. 按推荐的取舍（逐条记录）

1. **D1 取消 = decline 不中断**；中断本轮用现有「停止」（`turn/interrupt`）。
2. **越界询问档必须有人点**：插件不替宿主裁决；宿主长期允许规则不代放行由 P3-A 闸门保证（本切片不涉及）。
3. **D3 标题**：命令、写入文件、访问网络、向运行中的命令发送输入都用已批标题；没有用到「调用工具」（Codex 的扩展服务征询直接拒绝）。
4. **D5 只能申请更大范围直接拒绝**：扩权、带 `grantRoot` 的文件变更、`humanCommand`。`grantRoot` 是空串也拒绝（保守：任何字符串都视为申请写根）。
5. **扩展服务征询、向用户提问拒绝**：前者改为 schema 认可的 `action: decline`；后者 schema 没有拒绝值，沿用原有错误答复。两者都不出卡（copy-drafts §B.3 第 1 条要求在 P3-C 明确写成拒绝）。
6. **自动档不在本切片**：自动档 thread 仍是 `on-request` + `auto_review`，审查器判为仍需人确认的请求到达时 decline，由 P3-E 接宿主卡。只读档不变（`never`），只读档「自动拒绝写审计」也归 P3-E。
7. **没有端口不改配置**：召唤、成员任务、命令行没有会话控制下的审批卡，仍 `never`（越界由沙箱直接拒绝），不改成 `on-request` 再逐条 decline。
8. **空命令沿用「执行命令」**，越界用 `tool.side-effect { process }`；copy-drafts 建议目标行显示运行目录，但 `tool.side-effect` 的目标行显示 `tool` 字段，放运行目录会让审计里的工具名失真，所以目标行显示的是标题。
9. **文件变更没有路径**：`FileChangeRequestApprovalParams` 不带文件清单，卡片只能显示「写入文件」，看不到写哪个文件（`item/started` 的 `fileChange.changes` 有路径，但要按 item 缓存，未做；列入口子）。
10. **不新增文字**：Codex 的 decline 不带说明文字，没有拒绝说明需要复用。

## 7. 未覆盖风险与 12-03 后需指挥运行的真实冒烟

### 风险与未解决

1. **一切真实行为未实测**：只有 schema、录制回放与假进程证据。尤其是 `on-request` + `user` 在 thread 级（不带回合级 `sandboxPolicy`）是否照样在写工作区外时发审批请求——录制里的探针同时给了回合级 `sandboxPolicy`（`codex-approval-1796131732324.jsonl:10`），本插件只给 thread 级 `sandbox`（P2-6 的取舍）。冒烟第 1 步就是验证这点。
2. **文件变更与网络审批没有任何录制**：`item/fileChange/requestApproval`、带 `networkApprovalContext` 的命令审批只有 schema 证据（`codex-network-1796132027813.jsonl:74` 实际不带网络上下文）。
3. **writeStdin 审批**没有录制。
4. **文件变更卡片看不到路径**（§6 第 9 条）。
5. **执行记录**只在收到 `item/completed` 时写；回合被中断、进程退役拿不到终态时不写。
6. **真实产品链路**（桌面宿主出卡 → 点击 → 原生继续 / 拒绝、审计 requested / resolved / execution 各一条、R01 显示 Codex）未做，属真机验收。
7. 档位变化（越界询问 ↔ 自动）后经退订再续接是否应用新的 `approvalPolicy`，同 P2-6 风险 2，未实测。
8. Windows 全部未验证。
9. 指挥中途告知 core 的 `requester.pluginId` 已改名 `owner`：本切片代码与测试没有引用该字段，无需改动。

### 真实冒烟命令（需本机 Codex 与额度，macOS）

在本工作区根目录：

```bash
# 先构建依赖（若尚未构建）
for p in topos-core topos-plugin-contract topos-plugin-node-api topos-plugin-runtime; do (cd packages/$p && pnpm run build); done
# 运行 P3-C 真实冒烟（只此一条会调用 Codex）
cd packages/topos-plugin-external-agent && TOPOS_P3C_CODEX_SMOKE=1 npx vitest run test/smoke/p3c-codex-permission.smoke.test.ts
```

预期（用例内逐项断言，任何一项不符即红）：同一临时工作区、同一常驻进程，四个会话依次让 Codex `touch` 工作区外临时目录里的文件。

1. 允许一次：出卡（类别 `command`）→ 回 accept → 本轮完成，**目标文件存在**，执行记录 `ok: true`。
2. 拒绝：出卡 → decline → 本轮**完成**（没被中断），**目标文件不存在**。
3. 取消审批：出卡 → 宿主 cancelled → 仍回 decline → 本轮完成，目标文件不存在。
4. 卡片挂着时停止本轮：本轮结算为取消，申请的 `signal` 被中止（`serverRequest/resolved` 触发撤回），**目标文件不存在**。

若第 1 步一直不出卡（申请数为 0 直到 180 秒超时），说明 thread 级 `on-request` 不足以触发审批（§7 风险 1），需要改为在 `turn/start` 上给回合级 `sandboxPolicy`——先报给我再改，不在冒烟里临时调参。

另需人工真机补测：桌面端越界询问档的 Codex 会话写工作区外文件，卡头显示「权限审批 · 执行命令」与 R01「Codex」，允许 / 取消 / 停止各一次，核对文件存在与否、审计导出各条，以及卡片收起后不残留待答项。

## 8. 检查

- vitest：插件全量 158 个文件 915 条通过、2 个文件 4 条跳过（含两份真实冒烟）。变异还原后受影响 6 个文件 72 条全绿。
- typecheck：`tsc --noEmit` 通过（先构建 core / plugin-contract / plugin-node-api / plugin-runtime 的 dist）。
- lint：`eslint src test --max-warnings=0`、`prettier --check src test` 通过（录制摘录数组用 `// prettier-ignore` 保持一行一条，便于与原件逐行对照）。
- 插件边界门禁：`@topos/plugin-acceptance` `test/package/` 49 个文件 241 条全部通过。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：`PASS check#r20261201191305746-857ac9 tier=delta`，边界约定已确认；5 条 info 级 `gov/protected-paths` 指向 `control/` 与若干 `package.json`，都不是本切片改动的文件。

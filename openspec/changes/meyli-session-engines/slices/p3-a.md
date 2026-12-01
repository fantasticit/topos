# P3-A 回执：平台权限申请原语（会话控制端口 `askPermission`）

2026-12-01 · 实现代理 · 依据 `slices/p3-plan.md` §2、§5.1，`specs/engine/boundary.md` 末条「P3 取舍」。未提交。只做平台原语；界面（R01，P3-B）与插件映射（P3-C/D）不在本切片。没有新增界面元素，也没有新增文字（复用情况见 §5 第 1 条）。

**协议次版本：v2.7**（`PROTOCOL_MINOR_VERSION` 从 6 改为 7）。其他分支也在抬次版本，合并时请指挥按「当时最大号 + 1」对齐，同时改 `packages/topos-core/test/protocol/increments.test.ts` 中唯一写死的那个数字。插件协议版本不变：新方法不增加 manifest 键，沿用 P0-A 的先例。

## 1. 改动

### core（`@topos/core`）

| 文件                                     | 内容                                                                                                                                                                                       |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/protocol/requests.ts`               | 新增 `PermissionRequester { name, product?, pluginId }`；`PermissionRequest.requester?`                                                                                                    |
| `src/protocol/security.ts`               | `SecurityAuditEvent.requester?: { pluginId, name }`（CSV 列不变）                                                                                                                          |
| `src/protocol/version.ts`                | 次版本改为 7，变更史补一条                                                                                                                                                                 |
| `src/security/types.ts`                  | `ApprovalSubject.requester?`、`ApprovalSubject.userOnce?`；`ApprovalContext.withdrawn?`，表示闸门已不再等待应答                                                                            |
| `src/security/approval-policy.ts`        | `userOnce` 置位时：强制保护和拒绝规则照常裁决；允许规则、任务预批准、自主模式、完全访问都不代为放行；只读执行方直接拒绝（来源记 `mode-policy`）；无人值守判 `no-channel`；其余情况一律询问 |
| `src/security/approval-policy-gate.ts`   | `userOnce` 只生成 `allow/call` 一个候选，生成逻辑抽到 `promptCandidates`，以压住圈复杂度                                                                                                   |
| `src/security/approval-authorization.ts` | `requestOf` 把 `requester` 带进请求                                                                                                                                                        |
| `src/security/approval.ts`               | 闸门对每次应答单独给一个 `withdrawn` 信号，结束等待后（已答、超时、中止）中止；新增 `revalidate`：放行落定后复核不通过时，改判为 `cancelled/aborted`，并按同一个 auditId 追加一条更正记录  |
| `src/security/approval-audit.ts`         | `ApprovalAuditOptions.requester`，写入 requested、resolved、execution 三条中央审计                                                                                                         |
| `src/security/approval-verdict.ts`       | `deniedTexts` 增加 `mode-policy` 分支，对应只读执行方被拒（复用已有措辞，见 §5）                                                                                                           |

### node-api / runtime

- `packages/topos-plugin-node-api/src/session-input.ts`：新增 `PluginPermissionRequest`、`PluginPermissionOptions { signal?, unattended? }`、`PluginPermissionAnswer { decision, cause, modelText, input, recordExecution() }`，以及 `PluginSessionControl.askPermission`。请求不接受插件给的 `target`/`effect`，二者由宿主从越界推出，防止插件改写匹配目标来绕开拒绝规则。
- `packages/topos-plugin-runtime/src/data-scope-peers.ts`：白名单登记 `askPermission`，挂上代际守卫。

### host（组合根接线）

| 文件                                                  | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/permission-responder.ts`（新）                   | 主循环与插件路径共用的应答通道：发帧、切 `needs-input`、停槽；`withdrawn` 中止时用 `host.answerRequest` 按取消兑现，并广播待答名单。槽已被答掉时什么也不做                                                                                                                                                                                                                                                                                                                                                     |
| `src/run-driver.ts`                                   | 主循环改用上面的应答通道。**修复 P3 取舍第 12 条**：主路径审批超时后，旧卡片不再残留                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/plugin-session-permission.ts`（新）              | `askPluginPermission`：先校验形状，不合法抛 TypeError，不出卡也不入账；命令类违规的 `shell` 按系统填 bash/powershell，`sandboxMode` 以请求为准；每次申请单独建一个闸门，接 `host.security.policyFor`（审批模式、规则、强制保护、5 分钟超时、两本账），标 `userOnce`；`requester.pluginId` 按端口身份盖章；同一会话按认领串行（`permissionTail`）；撤回信号 = 认领级信号 ∪ 插件 `signal`；放行后复核三项：归属与工作区（`stillOwned`）、插件这一代是否 active、是否已撤回；`recordExecution` 只对放行结果写一次 |
| `src/plugin-session-control.ts`                       | `SessionClaim` 增加 `permissions`（AbortController）和 `permissionTail`；`askPermission` 方法；**`release` 按槽类型兑现**：审批槽走 `answerRequest(permission/cancelled)` 并广播，提问槽维持原样，随后 abort 认领级信号；停止（`bindStops`）时 abort 后换一个新信号，排队中尚未出卡的申请随之取消                                                                                                                                                                                                              |
| `src/permission-frame.ts`                             | 逐字段白名单加入 `requester`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `src/host-security.ts`、`src/host-approval-policy.ts` | `policyFor` 可带 `requester`，传给审计运行时                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

### 测试

| 文件                                                                                                      | 条数 | 覆盖                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/topos-core/test/security/approval-user-once.test.ts`（新）                                      | 12   | 允许规则、自主模式、完全访问三种情况下仍询问，且只有允许一次；选更大范围判串台；拒绝规则与强制保护不出卡；只读拒绝且两条审计都带请求方；无人值守判不可用；对照组（不置位时允许规则照常放行）；复核不通过时追加更正；`withdrawn` 在超时后和答复后中止                                                                                                                                                   |
| `packages/topos-host/test/plugin-session-permission.test.ts`（新）                                        | 14   | 真实宿主 + 中性夹具 `@fixture/mine`/`@fixture/other`：出卡形状、盖章、shell 按系统填；两本账加执行记录（只记一次）；取消；串台；工作区长期允许规则加自主模式仍出卡；只读不出卡但入账；无人值守；缺越界或缺身份时抛错且零审计；他人端口 NOT_OWNED；超时（假时钟）收卡，迟到点击回 false；撤回（含排队中撤回不出卡）；串行出卡；收回认领当场撤卡；放行后被别的插件接走；放行后代际不再 active 时追加更正 |
| `packages/topos-host/test/permission-responder.test.ts`（新）                                             | 2    | 主路径：超时后待答名单广播为空，迟到点击回 false；答复先到时收卡不重复广播                                                                                                                                                                                                                                                                                                                             |
| `packages/topos-host/test/session-input-claim.test.ts`（追加）                                            | 2    | **V11 真实组合根端到端**：注册表 → 生命周期上下文签发端口（经 runtime 白名单与代际守卫）→ 认领 → `askPermission` → 控制面 `session.answer` 放行 → 中央审计带盖章 pluginId；卡片停着时 `registry.drain` → 结算为取消、撤卡、迟到作答回 `ok:false`、旧端口抛 `PLUGIN_SESSION_CONTROL_UNAVAILABLE`                                                                                                        |
| `packages/topos-host/test/permission-frame.test.ts`（追加）                                               | 1    | `requester` 原样进帧；主循环请求没有这一格                                                                                                                                                                                                                                                                                                                                                             |
| `packages/topos-plugin-runtime/test/data-scope-session-control.test.ts`（改）                             | 2    | 端口带 `askPermission`；排空后抛 UNAVAILABLE                                                                                                                                                                                                                                                                                                                                                           |
| `packages/topos-core/test/protocol/increments.test.ts`（改）                                              | —    | 次版本 7                                                                                                                                                                                                                                                                                                                                                                                               |
| `packages/topos-plugin-external-agent/test/node/session-input/{conversation,session-input}.test.ts`（改） | —    | 假端口补 `askPermission` 桩（抛错），只为通过类型检查，不改行为                                                                                                                                                                                                                                                                                                                                        |

全部用例都不断言文案和颜色；import 走 `@/`；超时用注入的 `TimeoutSeam`（core）或 `vi.useFakeTimers` 加 `advanceTimersByTimeAsync`（host），不使用固定 sleep。平台侧用例和注释没有出现任何插件 id 或领域词。

## 2. TDD 记录

- runtime 白名单：先改用例，跑出 2 条红（`askPermission` 不在端口上，排空后也不抛错）；登记后转绿。
- 帧透传：先写用例，1 条红；加字段后转绿。
- 宿主 `askPermission`：先写 14 条用例，全部红（`askPermission is not a function`）；接线后剩 2 条红，修正用例写法（详见下一条）后全绿。
- 「放行后被别的插件接走」最初断言账上是 `[approved, cancelled]`。实测发现，认领被收回时撤回信号和答复同时到达，撤回赢了竞争，于是只有一条 `cancelled`。这条用例因此改为只断言「最终结局与最后一条记录都是取消」；能单独区分复核逻辑的，是另一条「代际不再 active」用例：那里不触发排空、撤回信号不响，只有复核能拦下。
- core 部分先写的实现、后补的用例，没有经历红灯；区分力由 §3 的变异检验证明。

## 3. 变异检验（改坏一处 → 跑相关用例 → 记录 → 逐字节还原）

| #   | 改坏处                                                   | 变红                           | 哪些红                                                                                   |
| --- | -------------------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------- |
| M1  | 去掉代际复核（`revalidate` 不再调用 `generationActive`） | 1 / 28                         | 放行后代际不再 active                                                                    |
| M2  | 去掉超时撤卡（应答通道不再监听 `withdrawn`）             | 3 / 28                         | 主路径超时撤卡；插件路径超时撤卡；插件撤回撤卡                                           |
| M3  | `release` 退回原状（只做输入取消兑现，不 abort）         | 2 / 34                         | 收回认领；V11 端到端排空（二者都是等不到结算而超时）                                     |
| M3b | 只去掉按类型兑现审批槽（保留 abort）                     | 起初 0 / 34，挪动断言后 1 / 34 | 见下方说明                                                                               |
| M4  | 长期规则代放行（evaluate 不走 `userOnce` 分支）          | core 5 / 268，host 2 / 26      | 允许规则、自主、完全访问三条；只读；无人值守；宿主「长期规则加自主仍出卡」「只读不出卡」 |
| M5  | 帧白名单丢掉 `requester`                                 | 1 / 29                         | 帧透传用例                                                                               |
| M6  | 白名单漏登记 `askPermission`                             | 2 / 2                          | 即 TDD 的红灯                                                                            |

杀不死的，如实记录：

- **M3b 第一轮没有杀死。** abort 会经 `withdrawn` 异步撤卡，把「按类型兑现」这一步掩盖掉了。我没有放宽断言，而是把断言挪到有区分力的位置：`releaseSessionClaim` 返回后，**同步**断言待答名单已经为空，因为收回认领后紧接着的相位广播不能再带着审批卡。改完后 M3b 会变红 1 条。
- M5 只有帧单元用例能抓到。宿主用例把 `emitFrame` 换成了替身，读的是 hub 上的请求而不是帧。
- 还原核对：`grep` 已确认没有残留变异标记；还原后两包相关用例全绿（host 39 条，core security 加 protocol 618 条）。

## 4. 检查

- vitest（只跑受影响部分）：
  - core：`test/security` 与 `test/protocol`，45 个文件 618 条全绿
  - host：权限、审批、主循环相关的 35 个文件全绿（plugin-session-_、permission-_、session-input-claim、gates、approval-_、host-approval-policy、host-command-pattern、attach-pending-authority、native/attention、request-hub、control-rpc、security-_、queued-_、rate-limit-_、run-failure、run-remedy、tool-failure-budget、deferred-capability-wiring、boundary-home、live-user-turn、sandbox-full-access）
  - runtime：全包 59 个文件 461 条
  - external-agent：`test/node/session-input` 8 个文件 51 条
  - acceptance：`session-input-wire`、`session-holder-gate-wire` 全绿
- 插件边界门禁：`platform-neutral-vocabulary` 和 `platform-plugin-ownership` **各红 1 条，命中的文件都不是本切片改动的文件**：`packages/topos-desktop/src-tauri/src/online-update.rs`（work）、`packages/topos-host/test/r35-attach-readiness.test.ts`（memory）。属于存量问题，不是本切片引入的；本切片新增与改动的文件都没有命中。
- typecheck：core、node-api、runtime、host、external-agent、app 都通过（为此先跑了一次 `pnpm --filter "@topos/host^..." run build` 生成依赖的 dist）。cli 有 1 条存量错误 `test/report/redact.test.ts:421`（ToolOutputReceipt 多余字段），与本切片无关。acceptance 的错误都是未构建的插件包 dist 解析不到，与本切片无关。
- lint：所有改动和新增的 ts 文件过了 `eslint --max-warnings=0`，`prettier --check` 通过。
- `sumi run check`：`PASS check#r20261201162514946-ace53c tier=delta`，边界约定已确认；另有 5 条 info 级 `gov/protected-paths` 提示，指向 `control/` 和若干 `package.json`，都不是本切片改动的文件。

## 5. 未解决 / 需指挥或用户决定

1. **不新增文字（按指挥要求已改）**：只读执行方被拒时（`approval-verdict.ts` 的 `mode-policy` 分支），给模型和给人的两份文字都复用仓库里已获批的那一句「本次运行为只读模式，禁止写入」（应用诊断视图 `session-replay-view.ts` 中 `read-only-mode` 的措辞），用 `sameText` 生成；结构化原因由审计的 `decisionSource: mode-policy` 承载。最初草拟的两句新文字已删除。这句话不含「下一步」，按不新增文字的规定，接受这一代价。
2. **无人值守 + userOnce** 沿用现有 `no-channel` 文案，其中「或预先添加允许规则」对这一类请求并不成立（允许规则不代为放行）。现有其他拒绝文案（客户端无法处理审批、送达失败、超时等）与「无人值守」都不符，没有可替换的句子，因此保持现状，作为已知的措辞偏差记录在此。只有无人值守输入才会走到这里。
3. **原生浮窗（plan D10）无需处理**：集成分支的 R39 已删除任务浮窗及 `desktop.attention.*` 方法，合并后不存在。本分支没有改动 `native/attention.ts`。
4. 停止时，当前停着的卡由 `dropSession` 兑现为取消，审计来源记作 `user`（应答方答了 cancelled），不是 `aborted`。这是沿用主循环的现状。
5. `execution.resolved` 仍然只能表达 ok 布尔；回合被中断、拿不到终态的情况由插件选择不回报（plan 风险 7）。
6. 认领期间每次申请都会打开并释放一次会话上下文（`openSessionContext` / `dispose`），用来写会话日志的 `approval.*`。认领与主循环互斥，不会交错写入；但这条结论没有做并发写的压力验证。

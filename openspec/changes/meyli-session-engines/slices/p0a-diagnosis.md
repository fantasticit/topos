# P0-A 诊断：本机 Codex / Claude Code 失败原因被吞、无法分类恢复

2026-12-01 · 诊断代理 · 只诊断不实现；基线为工作区 `codex-ux6-engine` 当前树（未提交改动仅 `package.json` 增加 SDK 依赖，与本诊断无关）。
依据：`specs/engine/boundary.md`（N14–N20 已批准）、`approval.md`「用户审批结果」、`research/verification.md`「P0 实现切分建议」第 1、2 条、`research/plan.md`「现状根因」。

## 1. 现象

- 用户在输入框 @ 本机运行时后，授权行只显示一句固定文案。`plan.md` 记录的是旧文案「无法读取运行时配置 / 未授权任何操作」；当前树已改成 `ExternalGrantRow.tsx:143-145` 的「运行时配置读取失败，请重新读取；若问题持续，请打开设置检查。」+「尚未发送任务」。**换了措辞，机制没变**：任何失败都落到同一句。
- 设置页「检查状态」在桌面端遇到程序升级、卸载、插件未激活等情况，一律显示「检查失败 / 本机程序启动失败，请查看应用日志并重试。」；网络、依赖缺失则显示「版本不兼容」。
- 任务运行失败时，任务卡（`TaskFailure.tsx:22-26`）把原始字符串直接给用户，可能是 `process capability 拒绝启动：executable-mismatch` 这类内部标识（违反 `user-facing-copy.md`）。

## 2. 关键事实：这不是一条链，而是三条互不相通的链

| 链           | 入口                                                                                               | 产生的失败                                                                        | 用户看到                                    |
| ------------ | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------- |
| A 配置读取   | 授权行 `GrantBand` → `external-agent.list`                                                         | 只可能是平台/插件层失败（插件未激活、surface 会话失效、配置存储不可用、连接断开） | 固定一句「运行时配置读取失败」              |
| B 可用性检查 | 设置页刷新 → `process-grants.authorize('check')` → `external-agent.check` → `checkExternalProfile` | 未安装 / 摘要失效 / 版本 / 登录 / 网络 / 依赖                                     | 设置卡片状态词 + detail；**授权行完全不读** |
| C 任务执行   | 发送 → 任务进程 `external-task-runtime` → provider 回合                                            | 授权、摘要、CLI 运行期错误（含登录失效）                                          | 任务卡原始字符串                            |

`external-agent.list` 只读配置（`control.ts:87-94`），**根本不启动 CLI**，所以授权行那句固定文案从来不是「未安装 / 版本 / 授权 / 登录」四类的结果。四类信号只存在于链 B 和链 C，而这两条链都没有接到用户发送时所在的输入区。`list` 的返回里其实带着已落盘的 `checks`（`config.ts` 的 `checks` 字段，`port.ts:131-148` 也解析了），但 `use-grant-catalog.ts:62-73` 只看档案在不在、启用没启用，**从不读 `checks` 里对应收件人的 `state`**。

## 3. 证据链（文件:行，路径相对仓库根）

### 3.1 链 A：配置读取失败在两层被吞

1. 宿主把控件失败统一成少数稳定码：`packages/topos-host/src/plugin-call-rpc.ts:37-55`（`PLUGIN_NOT_FOUND / PLUGIN_DISABLED / PLUGIN_UNAVAILABLE`）、`:67-69`（`PLUGIN_CONTROL_UNAVAILABLE`）、`:159-177`（调用中被停用 → `PLUGIN_CONTROL_OUTCOME_UNKNOWN`，其余 → `PLUGIN_CONTROL_UNAVAILABLE`）、`:274-277`（surface 会话校验）。插件自己抛的普通 `Error` 原样穿过。
2. 宿主序列化：`packages/topos-host/src/control.ts:621-627`——`ControlError` 的稳定码放进 JSON-RPC `error.data.code`，数字 `rpcCode` 放进 `error.code`；普通 `Error` 只剩 `-32000` + message，没有稳定码。
3. 桌面端 RPC 客户端：`packages/topos-app/src/platform/host/rpc-client.ts:6-14,60`——`RpcError.code` 是**数字**，稳定码在 `RpcError.data.code`。
4. **第一处丢失（平台层，iframe 路径）**：`packages/topos-app/src/app/routing/plugin-surface-port.ts:81-90` 读的是 `error.code`（数字），不匹配 `^[A-Z][A-Z0-9_]{0,63}$`，于是一律变成 `PLUGIN_SURFACE_REQUEST_FAILED`，message 一律换成「该操作未能完成。请检查插件状态后重试。」。
   - 既有回归 `packages/topos-app/test/app/composition/r29-surface-errors.test.ts` 用的是 `Object.assign(new Error(), { code: 'PLUGIN_SESSION_REVOKED' })`——**真实路径里从不出现字符串 `code` 的错误**，所以那条用例绿着，真实宿主错误照样丢码（见 §5 实验 E1）。
5. 嵌入式路径：`packages/topos-app/src/app/routing/plugin-surface-embedded-client.ts:48-55` 把原始 `RpcError` 直接交给插件界面，`code` 仍是数字。
6. **第二处丢失（插件层）**：`packages/topos-plugin-external-agent/src/surface/entries/use-grant-catalog.ts:27-37` 只认字符串 `code`，否则写 `CONFIG_READ_FAILED`；message 与 `data` 全丢。`grant.tsx:37-38` 只把 `problem / errorCode` 往下传；`ExternalGrantRow.tsx:135-147` 对 `read-failed` 只有一句兜底文案，`errorCode` 只写进 `data-external-grant-error-code` 属性（`:72`），用户看不见。

### 3.2 链 B：检查分类本身就错

平台进程能力的拒绝码（`packages/topos-plugin-node-api/src/node/`）：

| 拒绝码                                                                                 | 产生位置                                                                                                                        | 真实含义                                                                                            |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `grant-missing-or-revoked`                                                             | `process-policy.ts:373`                                                                                                         | 账本里没有这个（插件包摘要 × requestId × executableId）的授权：从没授权，或**插件包升级后摘要变了** |
| `grant-missing-or-stale`                                                               | `process-policy-broker.ts:207`                                                                                                  | 授权存在但插件身份字段对不上                                                                        |
| `executable-mismatch`                                                                  | `process-policy-broker.ts:210`（判据 `:170`：`granted.sha256 !== observed.sha256`）                                             | **已授权路径上的程序内容变了 = 程序升级后摘要失效（N18 的准确判据）**                               |
| `executable-resolution-failed`                                                         | `process-policy.ts:289`；`userSelected` 时解析的是 `realpath(grant.executable.path)`（`process-executable-resolver.ts:93-100`） | 已授权的那个文件不在了：可能是卸载，也可能是带版本号的安装目录被换掉                                |
| `plugin-inactive` / `deployment-denied` / `scope-expired` / `backend-launch-failed` 等 | broker `:192`、policy 多处                                                                                                      | 平台/部署问题                                                                                       |

拒绝以 `Error('process capability 拒绝启动：<code>')` 抛出，且**稳定码挂在 `error.code` 上**（`process-platform.ts:74-79`）。插件却用正则读 message：

- `packages/topos-plugin-external-agent/src/check.ts:96-104` `failureState`：只有 `grant-missing-or-revoked` → `permission-required`；其余所有平台拒绝 → `check-failed`；**其它任何文本 → `incompatible`**（`:103`）。
- `check.ts:106-113` `failureDetail`：所有平台拒绝 → 同一句「本机程序启动失败，请查看应用日志并重试。」，拒绝码丢弃。
- `check.ts:56-63`：`--version` 非零或空输出 → `incompatible`（不论原因）。
- `check.ts:64-71`：只有 `error.code === 'ENOENT'` 才是 `not-installed`。桌面端走平台进程能力，**永远不会产生 ENOENT**（未授权时先拿到 `grant-missing-or-revoked`，已授权后被卸载则是 `executable-resolution-failed`）。`未找到程序` 文本只在独立运行时 `node/program.ts:38` 出现。**结论：桌面端 `not-installed` 实际不可达。**
- `check.ts:90-92`：Codex 握手 / RPC / 进程退出抛出的任何异常 → `failureState(message)` → `incompatible`。
- `check.ts:129-135, 138-143, 162-163`：Claude `auth status` 启动失败或非零且非 JSON → `incompatible`。
- `check.ts:179-186`：Codex `app-server --help` 失败 → `incompatible`。
- `check.ts:222-237`：`account/read` 任意异常 → `auth-unknown`。

桌面检查入口还有一道前置：`surface/ui/ExternalAgentCenter.tsx:361` 先 `authorize(profile,'check')` → `surface/data/port.ts:100-129` → 宿主 `process-grant-rpc.ts:153-207`。程序找不到时 `resolveExecutable` 抛 `PROCESS_GRANT_INVALID`「未找到可执行程序…」（`:113`）——**这是桌面端唯一可靠的「未安装」信号，但它与另外九种「请求无效」共用同一个码**（`:41-43`），再经 §3.1 第 4 步被换成通用文案；`ExternalAgentCenter.tsx:233-234` 再 `String(failure)` 带着 `Error:` 前缀显示。检查根本没跑到 `check.ts`。

### 3.3 链 C：运行期失败只剩字符串

- `node/task-process-control.ts:108-115`：只有 `grant-missing-or-revoked` 换成产品文案；`executable-mismatch` 等原样上抛，最终经 `task-execution.ts:103`（`errorText(error)`）成为 `task.error` 字符串（`task-types.ts:129`），由 `TaskFailure.tsx:24` 直出——内部标识外露。
- Codex 登录失效信号被压平：协议 `TurnError = { message, codexErrorInfo, additionalDetails }`，`codexErrorInfo` 枚举含 `unauthorized`（`research/codex-schema/ServerNotification.json` 的 `CodexErrorInfo` / `TurnError` / `ErrorNotification`）。插件 `providers/codex-events.ts:60-67` 调 `providerErrorText`，后者 `providers/provider-error.ts:28-33` 按 `error → message → detail` 取第一个，**只留 message，`codexErrorInfo` 丢弃**。
- Claude 登录失效信号被忽略：SDK 类型 `SDKAssistantMessage.error?: SDKAssistantMessageError`，枚举含 `authentication_failed`（`@anthropic-ai/claude-agent-sdk@0.3.333` 的 `sdk.d.ts:4013,4097`；同一 stdout 协议，`sdk.d.ts:10700-10705` 说明 stream-json 每行就是 `SDKMessage`）。插件 `providers/claude.ts:57-58` 只取 `value.message`，顶层 `value.error` 不读。
- `ProviderEvent` 的错误只有 `{ kind:'error', message: string }`（`ports.ts:62`），没有类别位。

## 4. 根因

**失败类别从来没有以结构化字段存在过**：平台给出的稳定码（宿主 `data.code`、进程拒绝 `error.code`、CLI 的 `codexErrorInfo` / `authentication_failed`）在每一层都被降成一句话，下游再用正则猜；猜不中的统一落到兜底（`check-failed` / `incompatible` / `CONFIG_READ_FAILED` / `PLUGIN_SURFACE_REQUEST_FAILED`）。同时，用户发送时所在的授权行只消费「配置读取」这一条与 CLI 无关的链，从不读已有的检查结论，所以即使分类正确也到不了用户眼前。

## 5. 实验（临时用例已删除，工作区无残留）

| 编号 | 做法                                                                                                                                 | 结果                                                                                                                                                                                           | 结论                                                                                                                   |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| E1   | `topos-app` 临时用例：`bindSurfacePort` 的 perform 抛真实形态 `new RpcError(-32000, msg, { code: 'PLUGIN_CONTROL_UNAVAILABLE' })`    | outcome = `{ code: 'PLUGIN_SURFACE_REQUEST_FAILED', message: '该操作未能完成。请检查插件状态后重试。' }`                                                                                       | **证伪**「R29 后传输已保留稳定码」：真实宿主错误的码在平台层丢失                                                       |
| E2   | 插件临时用例：supervisor.launch 抛 `process capability 拒绝启动：<code>`（带 `error.code`）后跑 `checkExternalProfile`（Codex 档案） | `executable-mismatch / executable-resolution-failed / grant-missing-or-stale / plugin-inactive` → 全部 `check-failed` + 同一句 detail；只有 `grant-missing-or-revoked` → `permission-required` | **证伪**第一个假设「CLI 升级后显示的是『需要授权』」：摘要失效与插件未激活、卸载无法区分                               |
| E3   | `--version` 成功，`app-server` 进程 stderr 写 `network error: connection refused` 并退出 1                                           | `incompatible`，detail 为原文                                                                                                                                                                  | 网络/RPC 失败冒充「版本不兼容」；若按状态直接映射 N17 就会说谎                                                         |
| E4   | Claude：`--help` 齐全，`auth status` 退出 1、stderr `fetch failed: ENOTFOUND`、stdout 空                                             | `incompatible`                                                                                                                                                                                 | 同上                                                                                                                   |
| E5   | 真实 CLI：npm 安装的 `codex` 的 realpath 是 Node 脚本 `@openai/codex/bin/codex.js`；`env -i PATH=/usr/bin:/bin <该脚本> --version`   | stderr `env: node: No such file or directory`，退出 127                                                                                                                                        | 依赖解析失败（GUI 环境 PATH 缺 node 是现实场景）经 `check.ts:56-63` 会被判 `incompatible`                              |
| E6   | 真实 CLI（Codex 0.171.0，空的隔离 `CODEX_HOME`，只发 `initialize` + `account/read{refreshToken:false}`，不发回合、不耗额度）         | `{"account":null,"requiresOpenaiAuth":true,...}`                                                                                                                                               | 现有 `check.ts:226-233` 能据此判 `not-authenticated`，判据有真实证据                                                   |
| E7   | 同上会话发一个不存在的方法                                                                                                           | JSON-RPC `code:-32600`，message `Invalid request: unknown variant ...`                                                                                                                         | **不是 -32601**；旧版 CLI 缺某方法时的「能力不足」判据应按 `-32600 + unknown variant` 识别，不能按 -32601              |
| E8   | 真实 CLI（Claude Code 2.1.333，空的隔离配置目录，`auth status --json`）                                                              | 退出码 1，stdout 为 JSON：`loggedIn:false, authMethod:"none", loginExpiresAt:null, ...`                                                                                                        | 现有 `check.ts:138,159-160` 能判 `not-authenticated`；另有 `loginExpiresAt` 字段，可能用于「已过期」判据，但缺过期样本 |

被证伪的假设汇总：

1. 「授权行那句固定文案背后是程序授权失效」——证伪。授权行只消费 `external-agent.list`（纯配置读取），与 CLI 状态无关（§2）。
2. 「CLI 升级后检查会显示需要授权」——证伪（E2）。显示的是 `check-failed` 通用句。
3. 「R29 已让表面传输保留稳定错误码」——证伪（E1）。只对字符串 `code` 成立，真实 `RpcError` 不成立。
4. 「桌面端能判出未安装」——证伪（§3.2）。`not-installed` 在桌面端不可达，唯一信号在授权预览里且与其它原因共用 `PROCESS_GRANT_INVALID`。

## 6. 四类判据（现状能否判别 / 建议判据 / 证据等级）

| 类别                    | 现状                                                 | 建议判据                                                                                                                                                                                                                                                          | 证据等级                                                                                                                                                     |
| ----------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 未安装（N14+N15+N16）   | 桌面端不可达                                         | 用命令名解析不到可执行文件：平台授权预览 / 解析结果给出独立稳定码（建议 `PROCESS_EXECUTABLE_NOT_FOUND`）；独立运行时保留 `ENOENT`。`executable-resolution-failed` **单独不足以判未安装**，须再按命令名解析一次才能区分「卸载了」与「路径换了」                    | 代码证据充分；需桌面真机核实（卸载后检查）                                                                                                                   |
| 版本过低（N17）         | 无任何版本比较；`incompatible` 混入网络/RPC/依赖错误 | 只在**已证实能力缺失**时成立：Claude `--help` 缺所需 flag（`compatibility.ts:54-59`）、Codex 缺 `app-server` 子命令、必需 RPC 返回 `-32600 + unknown variant`（E7）。`{current}` 取 `--version` 输出解析（实测格式 `codex-cli 0.171.0`、`2.1.333 (Claude Code)`） | `{minimum}` **未核实**（`verification.md` V08：本机版本不等于最低线；SDK 的 `≥2.1.326` 只适用于 `mcpServersDelivery:'initialize'` 这一能力且当前产品未使用） |
| 程序授权失效（N18+N19） | 被并入 `check-failed`                                | 进程拒绝码 `executable-mismatch`（读 `error.code`，不读文案）。`grant-missing-or-revoked` **不是** N18：它也覆盖「从未授权」与「插件包升级」，N18 的「本机 {engine} 已更新」对这两种是假话                                                                        | 代码证据充分（E2）；升级后真机核实仍欠（V08 已登记）                                                                                                         |
| 登录失效（N20）         | 预检能判未登录（E6/E8）；运行期信号被丢              | 预检：Codex `account/read` → `account===null && requiresOpenaiAuth!==false`；Claude `auth status --json` → `loggedIn===false`。运行期：Codex `TurnError.codexErrorInfo === 'unauthorized'`；Claude 消息顶层 `error === 'authentication_failed'`                   | 预检有真实 CLI 证据；运行期只有 schema / 类型证据，**缺过期登录的真实录制**（不能为此登出用户账号，需人工准备过期凭据环境）                                  |

其余一律保留真实类别，归「检查失败」：网络（E3/E4）、RPC/握手超时、依赖解析（E5）、`plugin-inactive / deployment-denied / scope-expired / backend-launch-failed`、宿主 `PLUGIN_*` 码、surface 会话失效、`account/read` 异常。

### N17 缺最低线时的处理

`{minimum}` 没有实测来源前**不得渲染 N17**，也不得用本机版本号或 SDK 局部下限代填。建议：插件内设 `minimumVersion` 常量位，初值为未定义；只有当它有值且 `{current}` 解析成功、且比较结果确为低于时才渲染 N17。能力缺失但最低线未知时，保持现有 `incompatible` 状态与现有产品文案（`AVAILABILITY_LABELS.incompatible`「版本不兼容」与 `compatibility.ts:59` 的既有提示），并附 N15/N16 两个已批准按钮——这两个按钮已批准用于 S07。此处需要用户裁决：是否接受 S07 在最低线未知时暂用既有文案。

## 7. 恢复动作入口现状

| 动作                           | 现有入口                                                                                                                                                     | 缺口                                                                                                                                                                                                                                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| N15 重新检测                   | 控件 `external-agent.check` 已声明（manifest `declares.controls`），设置页刷新按钮在用（`ExternalAgentCenter.tsx:345-366`）；桌面端需先 `authorize('check')` | 授权行没有此动作；目前只有「重新读取」（`ExternalGrantRow.tsx:82-86`，只重读配置）                                                                                                                                                  |
| N16 选择其他模型               | 平台输入框模型菜单存在（`topos-app/src/features/models/ui/ComposerModel.tsx`）                                                                               | 插件界面**没有**打开它的能力：`topos-plugin-contract/src/surface-bridge.ts` 能力表里没有对应项                                                                                                                                      |
| N19 重新授权本机程序           | `port.authorize(profile,'run'                                                                                                                                | 'check')`（`port.ts:46-51,100-129`）→ `process-grants.authorize` → 宿主预览/确认弹窗（`plugin-surface-process-grants.tsx`、`process-grant-rpc.ts`）；所有插件界面都拿得到 `onAuthorizeProcesses`（`plugin-surface-platform.ts:17`） | 入口在设置页；授权行未接。注意 check 与 run 是两个 requestId，各自独立失效，N19 需两者都重授 |
| 发送阻断 + 草稿保留（F01–F04） | 无中性原语可让插件界面禁用发送                                                                                                                               | 需实现代理核实：靠插件在认领/派发时拒绝（草稿是否保留未验证），还是新增中性原语                                                                                                                                                     |

## 8. 建议修复方案（按层；平台层只加中性机制）

### 8.1 平台层（`topos-app`、`topos-host`、`topos-plugin-contract`；不得出现 Codex / Claude / 引擎等插件词）

1. `topos-app/src/app/routing/plugin-surface-port.ts:81-90`：稳定码按 `error.data.code`（字符串）优先、其次 `error.code`（字符串）取；message 继续用固定文案（保持「不转发不受信任对象」的既定安全立场）。
2. `topos-app/src/app/routing/plugin-surface-embedded-client.ts`：对 `RpcError` 做与 iframe 路径同形的归一（`{ code: 稳定码 }`），让两条路径给插件界面的错误同形。
3. `topos-host/src/process-grant-rpc.ts:113`：找不到可执行文件改用独立稳定码（建议 `PROCESS_EXECUTABLE_NOT_FOUND`），其余保留 `PROCESS_GRANT_INVALID`；预览 offer 增加中性字段 `replacesGrant: boolean`（同一身份已有授权且路径或摘要不同）。两者都是通用进程授权语义，不涉及具体程序。
4. 可选的中性原语（需用户批准范围后再做）：
   - `process-grants.inspect`（无弹窗，只回每个请求的 `granted | changed | not-granted | not-found`），用来在不打扰用户的情况下区分「未安装」与「摘要失效」；
   - `composer.openModelMenu`（无载荷），兑现 N16「打开原有模型菜单」。
     两者都新增表面能力，按协议次版本递增。

### 8.2 插件层（`packages/topos-plugin-external-agent`）

1. `src/check.ts`：
   - 新增中性内部字段 `AgentAvailability.cause`（建议取值：`program-missing | program-changed | grant-missing | capability-missing | signed-out | platform-denied | transport | dependency | unknown`），只作协议字段、不作产品词；`state` 集合保持不变以兼容已落盘数据（`config.ts:126-139` 会丢弃未知 state）。`config.ts` 的 `checkOf` 同步解析 `cause` 与 `reason`（原始拒绝码）。
   - `failureState / failureDetail` 改读 `error.code`：`executable-mismatch` → `permission-required` + `cause:'program-changed'`；`grant-missing-or-revoked` → `permission-required` + `cause:'grant-missing'`；其余平台拒绝 → `check-failed` + `cause:'platform-denied'` + `reason:<code>`；**兜底由 `incompatible` 改为 `check-failed` + `cause:'unknown'`**。
   - `incompatible` 只留给已证实的能力缺失（`compatibility.ts` 缺 flag、`app-server --help` 明确不支持子命令、`-32600 unknown variant`）；`--version` 非零按 stderr 判依赖问题（如 `env: node`）归 `check-failed`+`dependency`。
   - 解析 `version` 得 `{current}`；`minimumVersion` 未核实前不填。
2. `src/providers/provider-error.ts`、`codex-events.ts:60-67`、`claude.ts:52-58`、`ports.ts:62`：`ProviderEvent` 的 error 增加可选 `cause`；Codex 读 `codexErrorInfo === 'unauthorized'`，Claude 读顶层 `error === 'authentication_failed'` → `cause:'signed-out'`；其余 `codexErrorInfo` 保留原值作 `reason`，不映射成四类。
3. `src/node/task-process-control.ts:108-115`：读 `error.code`，`executable-mismatch` 产出结构化 `cause:'program-changed'`；内部拒绝码不得进入用户可见字符串。任务失败事实（`task-types.ts:129` 旁）增加 `failureCause` 字段，`TaskFailure.tsx` 按类别选已批准文案，未知类保留现有句式。
4. 授权行（`surface/entries/use-grant-catalog.ts`、`grant.tsx`、`composer/ExternalGrantRow.tsx`）：读取 `catalog.checks` 中收件人的结论，按 `state + cause` 选 N14 / N17 / N18 / N20 并挂 N15 / N16 / N19；`read-failed` 保留真实稳定码，界面仍用既有通用句，不冒充四类。`{engine}` 取档案显示名（插件侧，允许出现 Codex / Claude Code）。
5. 设置页 `ExternalAgentCenter.tsx:233-234`：不再 `String(failure)`；授权预览失败按稳定码区分「未安装」与其它。
6. 文案：主提示逐字用 N14–N20；脱敏后的真实原因只放在详情里（不含路径、用户名、令牌）。新增内部码只在协议字段中出现。

### 8.3 不做

不改守卫；不在平台写任何插件名或按插件分支；不自动安装、升级、登录；不改默认权限；不夹带 P1 模型下拉入口。

## 9. 需要的回归测试与变异思路

| 层                         | 用例（测行为，不断言文案或颜色）                                                                                                                                                                                                                                                      | 变异检验                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 平台 `plugin-surface-port` | 抛真实形态 `RpcError(-32000, m, {code:'PLUGIN_CONTROL_UNAVAILABLE'})` → outcome.code 保留；路径式码仍拒收                                                                                                                                                                             | 把取码改回只读 `error.code` → 用例必须红（E1 已证明会红）                                      |
| 平台嵌入路径               | 同一错误经嵌入客户端，插件拿到的 `code` 与 iframe 同值                                                                                                                                                                                                                                | 删除归一 → 红                                                                                  |
| 宿主 `process-grant-rpc`   | 命令名不可解析 → `PROCESS_EXECUTABLE_NOT_FOUND`；路径非法 → 仍是 `PROCESS_GRANT_INVALID`；已有授权且摘要变 → `replacesGrant:true`                                                                                                                                                     | 互换两个码 / 恒写 false → 红                                                                   |
| 插件 `check`               | 以 `error.code` 驱动的表驱动用例：`executable-mismatch`→program-changed；`grant-missing-or-revoked`→grant-missing；`plugin-inactive`→platform-denied；网络 stderr、RPC 退出、`env: node` 127 → **不是** `incompatible`；`-32600 unknown variant` 与 `--help` 缺 flag → `incompatible` | 把兜底改回 `incompatible`、把 mismatch 并回 check-failed、改成读 message 正则 → 各自至少一条红 |
| 插件 provider              | Codex `error` / `turn/completed` 带 `codexErrorInfo:'unauthorized'` → `cause:'signed-out'`；`usageLimitExceeded` → 不是 signed-out；Claude 消息顶层 `error:'authentication_failed'` → signed-out                                                                                      | 删除读取分支 → 红；把所有 codexErrorInfo 都映射成 signed-out → 反例红                          |
| 插件授权行                 | checks 中收件人各状态 → 呈现的类别标识（`data-*` 属性）与动作集合正确；`read-failed` 保留真实码且不出现四类标识；草稿不丢                                                                                                                                                             | 改成不读 checks → 红                                                                           |
| 端到端                     | 未安装、升级后摘要失效、登出、版本能力缺失四类 + 网络/RPC 反例，各走一次真实入口；取消不显示失败                                                                                                                                                                                      | 由指挥在真机执行；录制须脱敏                                                                   |

## 10. 未覆盖风险

1. **过期登录无真实样本**：运行期 `unauthorized` / `authentication_failed` 只有 schema 与类型证据；Claude `loginExpiresAt` 的取值语义未知。需人工准备过期凭据环境录制，不能为此登出用户账号。
2. **最低版本线未核实**：N17 在 V08 完成前不可渲染（见 §6）。
3. **Claude 升级可能「静默跑旧版本」**：本机 Claude 的 realpath 是带版本号的文件（`…/claude/versions/2.1.333`）。`userSelected` 授权解析的是旧授权路径的 realpath（`process-executable-resolver.ts:93-96`），升级后只要旧文件还在，摘要仍匹配，Topos 会继续执行旧版本而不是报 N18；旧文件被清理后才变成 `executable-resolution-failed`（会被误认作未安装）。超出 P0-A 范围，但会影响 N18 的可触发性，需要真机核实。
4. **Codex 的授权对象是 Node 启动脚本**：npm 安装时 realpath 是 `codex.js`，摘要只覆盖脚本，不覆盖真实原生二进制，也依赖 GUI 环境的 `node`（E5）。授权语义与依赖问题都超出 P0-A，只登记。
5. **`grant-missing-or-revoked` 的已批准文案缺位**：从未授权或插件升级时不属于四类，N18 的措辞不适用；沿用既有授权提示，是否可复用 N19 按钮需用户裁决。
6. **发送阻断无中性原语**：F01–F04 要求「保留草稿、禁用发送」，现有表面契约没有对应能力，靠派发时拒绝是否保留草稿未验证。
7. **check 与 run 两个授权独立**：只重授其中一个会出现「检查正常、运行失败」，N19 必须一次覆盖两者（`port.ts:105-110` 的两组请求）。
8. 本诊断未在桌面真机复现旧文案「无法读取运行时配置 / 未授权任何操作」当时的具体失败码（R29 诊断 `topos-desktop-ux-v6/slices/r29-diagnosis.md` §85 同样未取得）；修复平台丢码后，真机首个失败码才能被观察到。

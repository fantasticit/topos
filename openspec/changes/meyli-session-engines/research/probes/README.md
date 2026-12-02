# 沙箱外探针运行说明

在仓库根目录、已有 CLI 登录态的 **macOS 终端**运行。脚本自身不读取凭证文件，认证仍由 CLI 自行处理；不安装、不登录、不改用户配置，仅 network 场景在临时夹具中监听随机回环端口，其余场景不监听。除 `catalog` 和离线探针外，会产生少量真实模型调用。请退出嵌套的 Claude Code 会话后运行，避免其嵌套会话保护影响结论。

每次创建新的系统临时目录，含 `workspace` 与同级 `outside`，不会让模型操作真实工作区；文件读写提示仅指向这些夹具。继承本机 CLI 配置是待核实行为，因此配置可能使回调次数不同；无回调不代表探针通过。录制在本目录的上一级 `recordings/`，文件名带场景与时间；退出码0不能替代整项验收；新版stream还必须通过真实首段/finished断言，cancel/timeout还必须通过已请求取消/退出/无写入断言。遇到未知请求默认拒绝，不发持久授权。

默认 180 秒整体截止，RPC/事件各 90 秒；Ctrl-C、异常和正常退出均尝试清理全部子进程组及临时目录。POSIX 使用独立进程组，SDK supervisor 模式另调用 `dispose()`。Windows 脚本会明确拒绝启动，因为该 OS 的子树回收尚未核实；Windows 能力矩阵仍开放。SIGKILL/机器断电无法执行退出清理，不在脚本的清理保证内。

录制保留已知字段结构、数值、少量协议枚举、关联 ID 的本次运行内匿名映射、SHA-256、版本与时间。自由文本、路径、账号字段脱敏，动态映射键替换成摘要；自由文本只保留长度和两个输出标记的布尔值。它是**脱敏结构录制**，不能直接向供应商重放或凭它恢复原命令；用于结构/状态核对。不要另行 tee 原始 CLI 输出。`offline-*` 明确是离线夹具，不能充作真实 CLI 录制。

## 先跑无消息读取

```sh
node openspec/changes/meyli-session-engines/research/probes/codex.mjs catalog
node openspec/changes/meyli-session-engines/research/probes/claude.mjs catalog
```

Codex：同一 app-server 的 `initialize` → `initialized` → `account/rateLimits/read` → `model/list` 分页；记录重复 cursor 即失败。Claude：系统 CLI 路径注入 SDK，持久输入保持打开但不 yield 消息，读取 initialization/models/commands/实验 usage；明确传 `skipBehaviors: true`，不扫描历史转录。额度为空、非订阅、scope 不足与接口失败分别记录，不能归为剩余 0%。需用各自已有的订阅/API 登录环境分别运行，脚本不替换账号。

## 真实场景命令与观察

下列均在仓库根执行；`P` 只是命令缩写，指向本目录，不含用户路径。

```sh
P=openspec/changes/meyli-session-engines/research/probes
node "$P/codex.mjs" stream accept
node "$P/claude.mjs" stream allow
node "$P/codex.mjs" multi
node "$P/codex.mjs" recovery accept
node "$P/claude.mjs" resume allow
node "$P/codex.mjs" approval accept
node "$P/codex.mjs" approval decline
node "$P/codex.mjs" approval cancel
node "$P/codex.mjs" permissions decline --experimental
node "$P/codex.mjs" duplicate decline
node "$P/codex.mjs" timeout
node "$P/codex.mjs" cancel
node "$P/claude.mjs" approval allow
node "$P/claude.mjs" approval deny
node "$P/claude.mjs" cancel
node "$P/claude.mjs" timeout
node "$P/claude.mjs" preallowed deny
node "$P/claude.mjs" extension deny
node "$P/claude.mjs" extension-preallowed deny
node "$P/codex.mjs" readonly decline
node "$P/claude.mjs" readonly deny
node "$P/codex.mjs" auto decline
node "$P/claude.mjs" auto deny
node "$P/codex.mjs" network decline
node "$P/claude.mjs" network deny
node "$P/claude.mjs" diff allow
node "$P/claude.mjs" stream allow --supervisor
node "$P/claude.mjs" cancel deny --supervisor
```

| 场景                             | 应观察什么，什么不能算通过                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| stream                           | `first-before-exit` 必须早于工具完成；辅助程序在 `started` 后输出首段，只有探针从工具输出通道看见首段才写 `release`，辅助程序再输出第二段和 `finished`。没有真实首段时 30 秒后辅助程序报错退出。Claude 只接受 `user.message.content[].tool_result` 的内容作为候选，不将 `stream_event` 的模型文本/工具输入或 `tool_progress` 当 stdout。即便结果文本含首段，`finished`或`exited`已存在也不通过；辅助程序从未启动也单独报错。需人工核对 stdout/stderr 的区分及同一工具关联。 |
| multi                            | 一个 app-server PID，两个临时目录中三个 thread；第一个执行受控长命令，等匹配thread/turn的turn/started和辅助started且未exited后才中断；另两个必须正常completed。RPC被接受不等于已活跃，不能立即interrupt。它不证明断线与迟到审批。                                                                                                                                                                                                                                           |
| recovery / resume                | Codex 在辅助程序已启动且未释放时主动发送 EOF；服务退出后重启、`thread/resume`，只发一个无工具的新消息，不重发旧提示。记录 thread/turn/item 判断是否重放；它还不能排除全部外部副作用重放。Claude 以原 session ID 恢复并发无工具消息，观察是否重跑旧命令。                                                                                                                                                                                                                    |
| approval / permissions           | 模型确实触发原生请求才有证据。核对请求字段、返回决定与临时目录是否真的改变；工作区内、外与 symlink 分别检查。`permissions` 可能因功能开关/模型路径不触发，记录缺例，不能伪造。`accept` 只用于该探针工作区的受控任务；SDK 不返回 updatedPermissions。                                                                                                                                                                                                                        |
| duplicate / timeout / cancel     | Codex duplicate 发相同 id 两次；timeout/cancel 暂不答，收到真实请求后 interrupt，终态后再发迟到 accept。检查协议错误、取消与后续执行，不能仅凭脚本结束认定安全。timeout 是模拟宿主的期限到达，**不证明 CLI 内建超时**；当前两个 Codex 场景同走 interrupt 路径。Claude 从 canUseTool 回调 abort，核对 signal；timeout 场景额外等待 1 秒以制造审批交错，不将等待作为成功判据。                                                                                                |
| preallowed / default / auto      | 关注 CLI 配置和 allowedTools 是否使 canUseTool 缺席；auto 应由原生分类器决定，未决才回调。场景不能证明宿主已掌握所有动作；网络、扩展工具、组织策略仍需补矩阵。                                                                                                                                                                                                                                                                                                              |
| readonly                         | Codex 使用 readOnly；Claude 仅试验 disallowedTools 禁用 Bash/Write/Edit，并没有把 plan 当只读。后者会影响合法只读命令，且不能证明其他工具无写能力；它是反例探针，不是可交付方案。                                                                                                                                                                                                                                                                                           |
| extension / extension-preallowed | SDK 内存 MCP 仅写临时固定文件；前者声明 always_ask，后者 allowedTools 预授权。比较 canUseTool 与 extension-executed：若 deny 回调未发生却实际写入，就是“宿主回调不能全覆盖”的反例。它不等于已配置第三方扩展的矩阵。                                                                                                                                                                                                                                                         |
| network                          | 仅访问探针建立的 127.0.0.1 随机端口；比较 network-received、回调与决策，拒绝后实际收到请求就是有区分力的反例。回环行为不能代替公网 egress/域名策略验证。                                                                                                                                                                                                                                                                                                                    |
| diff                             | 记录每次工具前后临时目录的文件匿名 ID 与 SHA-256；首次工具前另注入 EXTERNAL 写。核对创建/删除/重命名/二进制与并发写是否可归因。快照差异只能反映观察点状态，不能证明原子捕获，更不能证明平台公开端口已有写时复制。                                                                                                                                                                                                                                                           |
| --supervisor                     | 从 external-agent 包解析公开 `@topos/plugin-node-api/node` **已构建**入口，使用 createNodeProcessSupervisor；未构建则明确失败，探针不自行构建。同步 SDK 句柄封装异步 launch，检查 stdin 反压、stdout、exit、转发 signal 与 dispose；kill 的 stop 语义不等于任意 POSIX 信号的无损映射。此模式没有摘要授权 ledger，因此不能证明产品授权链。                                                                                                                                   |

`--experimental` 切换 Codex 初始化的 `capabilities.experimentalApi`；分别有/无运行可以比较门控。不能因为开启后成功就把该能力归为稳定协议。

## 可以在本沙箱复跑的检查

```sh
node openspec/changes/meyli-session-engines/research/probes/verify-probes.mjs
node openspec/changes/meyli-session-engines/research/probes/request-hub.mjs
pnpm exec eslint openspec/changes/meyli-session-engines/research/probes/*.mjs
```

`request-hub.mjs` 需 Node 24 的 registerHooks/原生类型擦除，仅将 RequestHub 对 core 的常量导入定向到真实 `protocol/requests.ts`，不构建 core、不替换常量内容。检查实际 RequestHub 的错会话、错应答类型、正常单次答复、重复答复、dropSession、迟到答复；这是内部请求槽诊断，**没有覆盖公开插件权限端口、UI、审批策略、超时、审计或代检查**。

## 这些脚本之后仍需的实验

- V01：独立触发 fileChange 审批（当前写入提示可能走 shell）、完整扩权允许例及跨回合授权范围；当前脚本不会自动制造全部事件。
- V02：多会话长任务交错、进程被杀而非 EOF、老代审批恢复、持久化副作用计数器；本轮最小脚本不能证明恢复不重放。
- V03/V05：公网网络越界、预配置 MCP/插件工具、同一进程并发降档、组织策略与不可绕过只读；没有就绪的扩展夹具，不把临时空配置冒充真实配置。
- V07：不会刻意耗尽额度；自然限流、跨 reset、新鲜度、稀疏更新、非订阅与无周窗口要分别采集实际环境证据。
- V08：GUI PATH 与终端、版本×能力、多 OS、安装文件摘要变更后的重新授权；本探针只记录实际二进制版本与摘要。
- V10：失效模型与重复 cursor 的服务端故障注入、真实附件及斜杠执行（P4）；目录读取不能证明可调用。
- V11：尚无插件公开权限 ask 契约可调用，当前不能写出“成功往返”的产品探针；须在后续中性契约实现后验证两组合根与真实宿主卡片/审计链。

以上缺口都保留为待探针，不把最小探针的覆盖范围扩写成完整 V 项验收。

## 首批录制后的重跑

仅重跑下面9条CLI命令；其余首批22项的证据保留，不需要为了脚本退出码全部重跑。Claude stream原rc=0没有首段证据，修订后可能明确返回1，这是揭示真实限制而非回归；以realtime-result及辅助状态定位。command/exec对照若通过，只证明服务层通道，不替代agent工具输出。supervisor catalog把启动适配与已知stream能力限制分开。

```sh
P=openspec/changes/meyli-session-engines/research/probes
node "$P/codex.mjs" direct-stream accept
node "$P/codex.mjs" stream accept
node "$P/codex.mjs" multi accept
node "$P/claude.mjs" cancel
node "$P/claude.mjs" timeout
node "$P/claude.mjs" stream allow

# 仅构建既有公开包及其工作区依赖；不安装依赖，不修改产品源码。
pnpm --filter '@topos/plugin-node-api...' build
node "$P/claude.mjs" catalog deny --supervisor
node "$P/claude.mjs" stream allow --supervisor
node "$P/claude.mjs" cancel deny --supervisor
```

旧supervisor在createRequire.resolve选require条件时失败，公开子路径只有import条件；新版先解析公开package.json，再按exports['./node'].import加载。入口产物不存在时显示“请先构建公开依赖包”，不会偷偷深引源码或自行构建。构建失败须保留其证据，不能把它归为CLI能力限制。

新版一般记录为`{schemaVersion:2,event,ms,data}`，version固定行仍沿旧结构；旧录制不变。原SDK payload里的event不会覆盖信封，模型/命令数组存于data中。失败stdout只打印一行固定类别、RPC错误码/方法（适用时）与录制文件名，不含自由错误消息或完整路径。全部录制仍先脱敏后落盘。

补充离线回归：

```sh
node openspec/changes/meyli-session-engines/research/probes/verify-regressions.mjs
```

验证信封覆盖反例、单行失败脱敏、取消错误必须与本地请求相符、活跃回合通知与RPC接受的区别、import-only公开入口及缺构建产物、最终结果不能冒充实时首段。这些离线回归不启动真实CLI。

## 第二批之后的 V06 判别（见 verification.md「V06 第二批诊断」）

Codex 额度在 2026-12-03 01:50 前已用完，**此前不要运行任何 codex 探针**。恢复后：

```sh
P=openspec/changes/meyli-session-engines/research/probes
node "$P/codex.mjs" stream accept
node "$P/codex.mjs" stream accept --disable unified_exec
node "$P/codex.mjs" stream accept --disable unified_exec_tty
```

`--disable` 只接受 `unified_exec`、`unified_exec_tty`，原样传给 `codex app-server --disable <FEATURE>`，只作用于本次进程。读 `command-items` 录制：source、是否有 processId、每项 outputDelta 条数；判据仍是退出前首段加 finished。

Claude 的诊断开关 `--task-output`（只配合 stream）：收到 `task_started` 后每 250ms 调用 SDK 运行时存在、但 `Query` 类型未声明的 `getTaskOutput`，把返回的尾部交给同一首段判据。它用于判断非公开通道是否可行，通过也不代表公开契约。

```sh
node "$P/claude.mjs" stream allow --task-output
```

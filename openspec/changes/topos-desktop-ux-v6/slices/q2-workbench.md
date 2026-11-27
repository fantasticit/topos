# Q2 开发工作台与自动化：实现 A 回执

日期：2026-11-27。范围：能力层，无新界面。本回执记录已落地部分，不代表 11 个差距单元的完整 spec 已验收。未提交、未推送，未修改锁文件；未修改此前已作废的 HTML。

## 已落地能力与真实入口

新增七个插件包均有 `dist/plugin.js` 模块入口、完整 manifest、公开控制贡献，并纳入桌面发行目录。入口用例核对模块实际注册的全部控制方法；宿主既有 `plugin.call` 负责 RPC 转发。调用所需的可执行程序仍须通过声明、发行上限和用户授权交集；发行清单不自动授权。

| 差距单元 | 已实现                                                                                                                   | 当前边界                                                                                               |
| -------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| G08      | 开发插件的隔离目录创建、引用获取/释放、引用阻止回收；真实路径和设备/文件身份重验；脏目录保留；安全点捕获、预览、确认恢复 | 安全点只含 Git 已跟踪文件，返回明确排除项；恢复不改暂存区。工作区图标、任务移动、脏目录归档未完成      |
| G10      | 通用受控 PTY 启动、输入、尺寸、中断、真实退出；插件终端的任务归属、请求去重、代校验、有界输出和缺口标记                  | 重启投射 interrupted；无 PTY/授权时启动失败，不假装运行。真实原生模块待安装验收                        |
| G11      | 本地 Git 状态、工作区/暂存区差异、整文件暂存/取消暂存、正常 hooks/GPG 提交；仓库写锁和快照重验                           | 不提供 PR、推送；片段选择、独立 discard、持久提交幂等回执未完成                                        |
| G12      | 显式来源文本的派生只读追问、独立取消、真实 outcome 读取、结果引用返回                                                    | 回流只返回 draftOnly 引用；不自动提交原任务。提升为独立任务及协作观察适配待其他 owner                  |
| G19      | 本机 Node/sh 脚本、语法检查、前检、真实退出码、超时、取消、输出限额、执行记录                                            | 接现有调度/手动运行；脚本不提交模型任务。0 放行、前检 2 跳过、其他阻断；语法检查 2 仍阻断              |
| G20      | Webhook 本机事件筛选草稿、CAS、未连接状态                                                                                | 无监听器、接收 URL、服务结果或后台重连                                                                 |
| G21      | 本机模板快照、创建独立且默认停用的实例；new/persistent/existing 目标选择；归档/失权目标在派发检查时停用自动化            | 使用已有 sessions.exists 的归档判据；缺目标不造替代任务。即时生命周期订阅及完整引用租约尚缺 owner 合同 |
| G37      | 本机 Shell 枚举与偏好、偏好失效回退；本机已安装 TypeScript 服务探测、启用配置、真实 quick-info                           | 不下载工具链；只承诺 TypeScript 查询。链接打开/嵌入浏览器偏好待 Q4                                     |
| G56      | 主机配置草稿、字段校验、CAS、删除；提供文本的真实公钥解析与 SHA-256 指纹                                                 | 始终未连接；不读取私钥、不探测主机。安全密钥生成、文件选择和 OpenSSH 导入未完成                        |
| G66      | Markdown/HTML 草稿、生成、CAS、独立副本保存；既有邮件插件的本机草稿和未连接可用性                                        | 当前文档渲染 owner 不接收这两种源格式，preview 明确 unavailable；无 PDF 假预览、邮件发送               |
| G68      | 显式选定来源的生成/取消、重启中断投射、审阅、peers 应用；技能 owner 的完整文件集合校验、CAS、事务日志、备份、启动恢复    | 应用仅经技能 owner；缺依赖不直写。来源资源选择器、来源消息读取与系统级敏感信息检测未完成               |

终端关闭现在等待真实进程停止、退出记录写入及附件回收；专项用例阻塞退出写入以验证关闭不会提前返回。脚本取消等待在途执行结束和结果记录；同一进程内同一窗口并发请求共用结果，重启未确认运行不重放。

## 公共接口与导入路径

### 平台通用接口

均从 `@topos/plugin-node-api` 公开导出；实现位于本包 `src/`，宿主不引用任何插件标识或业务词。

```ts
interface PluginProcessTaskAccess {
  open(input: { workspaceId: string; operationId: string }): Promise<{
    processes: PluginProcessAccess;
    close(): Promise<void>;
  }>;
}
// PluginControlContext 与 PluginBackgroundServiceContext.processTasks 为可选端口。
// processes.workspaceCwd 为不透明引用，调用者不能自造其他目录引用。
// DuplexProcess 增量字段：resize?(columns, rows)、interrupt?()。
// ProcessLaunch / PluginProcessLaunch 增量字段：pty?: {columns, rows}。
// process 权限声明增量字段 pty?: boolean；缺省拒绝。
```

- 宿主接线：`packages/topos-host/src/plugin-process-tasks.ts` 的 `createPluginProcessTasks(host, plugin, parent?)`；在控制 RPC 和后台服务上下文真实注入。插件排空、用户作用域失效和显式 close 共用回收；目录绑定校验真实路径、设备与 inode。同路径目录替换被拒绝。
- `PluginControlContext.completePrompt?(slot: string, prompt: string, signal?: AbortSignal): Promise<string>`：宿主 `src/plugin-control-completion.ts` 按精确插件代、声明槽和实际绑定验证；只返回文本，不传凭据、工具或会话历史。异步生成单独登记在途账本，排空中止并等待；输入、输出各限制 1 MiB。
- `scopedDocuments<T>(context, namespace)`：`src/scoped-documents.ts`，返回 `read(id)`、`list()`、`write(id, expectedRevision, value)`。文档持久化含 version/id/revision/createdAt/updatedAt/value；写入必须有存储锁，最多 8 MiB。用户、作用域、路径段、损坏封套和修订冲突均检查。namespace 必须由插件声明。
- `PluginControlContribution` 移至独立文件并由原入口重新导出，已有导入路径不变。

### Q2 owner 对外提供的插件控制

统一通过 `plugin.call` 调用；跨插件须声明依赖并走 `context.peers.call`，不导入插件内部实现。下列字段为当前实际合同，与 spec 的拟合同差异已列出，不要求消费方猜测。

| owner / 实现入口                                        | 方法与主要签名                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@topos/plugin-development` / `src/control.ts`          | `repository.status({workspaceId}) -> {revision,status,working,staged,head,untracked}`；stage/unstage 增加 `{expectedRevision,paths}`；commit 增加 `{expectedRevision,message} -> {commitOid}`                                                                                                                                   |
| 同上                                                    | `checkout.create({workspaceId,baseRef}) -> {id,baseOid,state,identity}`；inspect/release 接 `{workspaceId,id}`；acquire 再传 sessionId，返回 lease.id；release-lease 再传 leaseId                                                                                                                                               |
| 同上，供 Q1 恢复消费                                    | `savepoint.create({workspaceId}) -> {id,oid,excluded}`；preview 接 id，返回 `{id,revision,excluded,diff}`；restore 接 `{workspaceId,id,expectedRevision,confirmed:true} -> {id,restored:true,excluded}`。当前不是完整文件历史事务；未跟踪文件不恢复                                                                             |
| `@topos/plugin-terminal` / `src/control.ts`             | `terminal.open({workspaceId,sessionId,requestId,columns,rows}) -> descriptor`；list；read/write/resize/interrupt/close 均需相同任务归属与 `{id,generation}`。read 支持 afterSequence，返回 chunks/sequence/gap；write 传 text                                                                                                   |
| 同上 / `src/preferences.ts`                             | `terminal.shells`、`terminal.preferences.read`、`terminal.preferences.save({shellId,expectedRevision})`                                                                                                                                                                                                                         |
| `@topos/plugin-side-inquiry` / `src/control.ts`         | `inquiry.create({workspaceId,parentSessionId,requestId,sourceText,question})`；read/cancel/return-reference 接 `{workspaceId,id}`。return-reference 仅在真实成功后返回 draftOnly 引用                                                                                                                                           |
| `@topos/plugin-learning` / `src/control.ts`             | `learning.start({workspaceId,requestId,sourceText})`；read/discard/preview/apply 接 `{workspaceId,id}`，apply 再传 requestId                                                                                                                                                                                                    |
| `@topos/plugin-skill` / `src/proposal-control.ts`       | `skill.proposal.snapshot({name}) -> {name,files,revision}`；preview 接 `{name,files:[{path,body}]}`，返回 reviewToken/proposalDigest/baseRevision/changes/removed；apply 接 `{requestId,reviewToken,proposalDigest,files}`，返回 `{name,revision,receiptId,previousRevision}`。token 绑定当前用户、目标、完整集合和 30 分钟期限 |
| `@topos/plugin-automation` / `src/node/control.ts`      | 保留既有 save/run；task 增加 execution/precheck/binding；`automation.execution.read({windowKey})`、`automation.execution.cancel({taskId})`；template.list/save/instantiate 与 webhook-draft.read/save 见 `src/node/configuration-control.ts`                                                                                    |
| 同上                                                    | execution 为 `{kind:'script',script:{runtime:'node'\|'sh',path,args,timeoutMs}}`；precheck 同 script；binding 为 `{kind:'new'\|'persistent'\|'existing',sessionId?}`。模板保存需 workspaceId/id/task/expectedRevision，实例化需 workspaceId/id/taskId/expectedRevision                                                          |
| `@topos/plugin-ssh` / `src/control.ts`                  | `ssh-config.list/save/remove`、`public-key.inspect({publicKey})`、`ssh.availability`。save 接 id/expectedRevision/label/hostname/username/port/publicKey?                                                                                                                                                                       |
| `@topos/plugin-code-intelligence` / `src/control.ts`    | probe/configure/quick-info 均需 workspaceId；configure 再传 enabled/expectedRevision；quick-info 再传 path/line/offset                                                                                                                                                                                                          |
| `@topos/plugin-document-workshop` / `src/control.ts`    | `document-draft.read/save/generate/publish/preview` 均需 workspaceId/id；save 传 expectedRevision/name/format/body；generate 传 instruction；publish 传 expectedRevision/requestId，返回既有 workspace.saveFile 真实回执                                                                                                        |
| `@topos/connector-netease-mail` / `src/local-drafts.ts` | `mail-draft.list/read/save/availability`；read/save 需 workspaceId/id；save 再传 expectedRevision/to/subject/body。仅本机草稿，不生成发送回执                                                                                                                                                                                   |

技能提案文件限额为 100 文件、总计 5 MiB、单文件 1 MiB。拒绝路径穿越、符号链接目标、重复大小写路径、控制字符、环境文件路径与过深目录；只写审阅过的完整集合。事务临时文件和备份放技能 owner 独立 namespace，不进入技能来源扫描。prepared 日志可恢复成完整新版或旧版；无法判定的外部修改保留文件并返回 RECOVERY_REQUIRED。

## 未完成项与跨组阻塞

1. **G08/Q1/Q6**：Q1 task.inspect/relocate 和资源保留适配没有可消费的确定签名，未自行改任务归属。尚无面向 Q6 的统一保留理由控制；可读取 checkout.inspect 的实际 leases，但不能冒充全局资源租约。
2. **G08/G11 本切片剩余**：工作区图标资料、脏目录归档/恢复、独立 discard、逐片段暂存、持久提交 requestId 回执、安全点恢复的持久 requestId 回执尚未完成。现有整文件写操作会重验快照；不能把这些未完成项算作完整开发工作台验收。遇到脏目录直接保留并阻断回收。
3. **G12/Q1/Q5**：追问提升为独立任务、后台协作观察、来源消息范围读取尚缺 owner 公开接口；当前只接受用户显式提供的来源文本，不跨包读取会话存储。
4. **G21/Q5**：已有 sessions.exists 会排除归档任务，因此派发时可真实暂停；归档/删除即时订阅、跨窗口运行租约、首次 persistent 创建失败后的恢复仍未完成。暂停/删除与新一轮并发派发的完整竞态还需汇聚验证，不声称已有完整生命周期闭环。
5. **G37/Q4**：OpenTargetPort 的确定导入路径/合同尚缺；没有自行补浏览器 owner。代码智能仅 quick-info，未实现完整补全/定义/重命名协议。
6. **G56/Q5**：控制上下文无安全密钥输入/原生公钥文件选择端口；未把私钥或口令通过普通 JSON RPC 传入。公钥生成、已授权配置文件导入仍未完成，availability.keyGeneration 明确 false。
7. **G66 渲染 owner**：现有渲染能力只支持 PDF/Office，不支持 Markdown/HTML 源渲染。源文件编辑/生成/独立保存可用，PDF 预览与导出不可用。生成暂无独立持久操作控制，取消依赖调用/插件信号。
8. **G68**：文件/消息来源资源适配、完整敏感信息扫描、模型路由快照与提案自动清理未完成。当前只处理显式有界文本；路径规则不能被描述成完整敏感信息审计。

这些项需要继续实施或 owner 合同，不能以界面阶段占位替代。未新增需要重新裁决的产品方向；已采纳的裁决保持不变。

## 验证命令与结果

未跑全仓测试。下列命令仅覆盖受影响包，最终结果以最后一次修复后的输出为准。

```sh
# 七个新增包：终端、开发、追问、学习、SSH、文档制作、代码智能
pnpm --filter @topos/plugin-terminal --filter @topos/plugin-development --filter @topos/plugin-side-inquiry --filter @topos/plugin-learning --filter @topos/plugin-ssh --filter @topos/plugin-document-workshop --filter @topos/plugin-code-intelligence test

pnpm --filter @topos/plugin-node-api exec vitest run test/scoped-documents.test.ts test/node/pty-supervisor.test.ts test/node/process-policy-broker.test.ts test/node/supervisor.test.ts test/process-capability-provider.test.ts
pnpm --filter @topos/plugin-contract exec vitest run test/process-capability.test.ts
pnpm --filter @topos/host exec vitest run test/plugin-process-tasks.test.ts test/plugin-process-scope.test.ts test/plugin-control-completion.test.ts test/plugin-background-services.test.ts test/plugin-background-generations.test.ts
pnpm --filter @topos/plugin-automation exec vitest run test/node/script-runner.test.ts test/node/configuration-control.test.ts test/node/dispatch.test.ts test/task-doc.test.ts
pnpm --filter @topos/plugin-skill exec vitest run test/proposal-control.test.ts test/proposal-transaction.test.ts test/control.test.ts test/plugin-entry.test.ts test/skill-source.test.ts
pnpm --filter @topos/connector-netease-mail exec vitest run test/local-drafts.test.ts
pnpm --filter @topos/plugin-acceptance exec vitest run test/package/bundled-manifest-contract.test.ts test/package/distribution-catalog.test.ts test/package/platform-plugin-ownership.test.ts test/package/plugin-no-platform-layout.test.ts test/package/plugin-cross-package-boundary.test.ts test/package/plugin-no-platform-path.test.ts test/package/plugin-no-testing-in-src.test.ts
```

- 新增包：终端 4、开发 5、追问 2、学习 2、SSH 2、文档制作 2、代码智能 2 条；入口注册、真实 Git 仓库和真实本机 TypeScript 查询均验证。
- 通用进程/存储 37 条、契约 11 条、宿主 25 条、自动化 66 条、技能 26 条、邮件 1 条、边界 73 条通过。
- 13 个受影响包的 typecheck、lint 通过：上述七包，加 plugin-node-api、plugin-contract、host、plugin-automation、plugin-skill、connector-netease-mail。执行方式为同一 `pnpm --filter ...` 包集合分别运行 `typecheck` 和 `lint`；后续改动的包又定向复跑。
- node-api 包脚本不含 test lint，另运行 `pnpm exec eslint packages/topos-plugin-node-api/test/scoped-documents.test.ts packages/topos-plugin-node-api/test/node/pty-supervisor.test.ts`，通过。
- 七个新增包用上述同一 filter 集合运行 `build`，全部通过；随后直接 import 七个 `dist/plugin.js` 编译入口并 activate，44 个控制方法与各自清单逐项一致。
- 为验证公开入口，构建了受影响依赖的本地产物；新包测试不再用新增平台内部路径别名。未安装新依赖，仅建立 git 忽略的工作区本地解析链接；这些链接不进入交付文件。
- 边界扫描与其他包 Vitest 同时启动曾扫到 Vite 已删除的临时配置文件；停止并发启动后原命令 73 条通过，未修改守卫。终端持久化竞态及技能入口旧注册断言已修复并复跑。

### TDD 与变异证据

- 宿主目录同路径替换用例先红，补真实路径和设备/inode 校验后绿。
- 存储损坏封套用例先红（原始 SyntaxError），补 STATE_CORRUPT 投射后绿，原文件保持不变。
- 终端关闭持久化门控用例先红（退出记录尚被阻塞，close 已返回），补等待退出持久化后绿；不使用墙钟等待。
- 手工变异：将 scoped-documents.ts 的 revision 比较改成恒假，运行该模块两条用例：并发 CAS 用例失败 1 条，另一条通过，退出码 1。随后逐字节还原；当时原文与恢复文件 SHA-256 均为 `12871fcd0fd9db2b3dc35701f79c05fc411c4b2f42743a36c86fcfb363287728`。之后增加封套时间字段并提取解码函数属于独立正常改动；最终模块两条用例再次通过。

### Sumi

开工已按指令执行 boundary confirm、task/context。实施中 `run check` 返回 PASS，记录 `check#r20261127041836294-6df51f`；回执写入后的检查亦返回 PASS：`check#r20261127042558118-b83cf0`，tier=delta。`core-modules.json` 增加本切片源文件到定向 Vitest 的映射，没有放宽任何守卫。

## 指挥需要复验

- 新批准依赖只在 `packages/topos-plugin-node-api/package.json` 声明 `node-pty: 1.1.0`，锁文件未改。请统一安装/更新锁文件并完成目标平台原生构建。
- 真实 PTY：macOS/Windows 启动、中文输出、resize、Ctrl-C、前台/后台子进程退出、关闭与插件卸载回收、窗口重新挂载、缺原生模块的降级。模拟绑定单测不能替代这些验证。
- 原生/桌面打包和跨平台树回收未实测；本轮无 Rust 文件变更，无 cargo 编译结论。
- 需要监听端口的宿主联调用例本轮未跑：`host-process-policy-wire.test.ts`、`plugin-call-rpc.test.ts`、`plugin-call-scope-rpc.test.ts`、`plugin-call-scope-close-rpc.test.ts`、`plugin-call-drain.test.ts`、`plugin-call-request-abort.test.ts`；其公共 support 会探测/使用本机端口。请汇聚后复验真实 RPC 和授权上下文。
- 原生真实授权链、跨窗口并发、自动化暂停/删除竞态、低磁盘与崩溃注入、插件完整卸载重载待汇聚验证。

## 留给界面阶段

R1 应用壳合入后，在 gallery 使用真实 antd 组件接上述 RPC；重做亮暗/窄窗、主态/空态/失败/取消/恢复及键盘路径。独立 HTML 不作为交付或视觉验收证据。新 UI 不得展示未落地的操作，不得将未连接状态变成模拟连接结果。

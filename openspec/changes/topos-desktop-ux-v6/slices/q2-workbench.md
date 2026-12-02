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

## 界面初稿阶段：真实壳 gallery（2026-11-27）

### 本轮交付

- 新增 12 个 owner gallery 入口：Q2-08、Q2-10、Q2-11、Q2-12、Q2-19、Q2-20、Q2-21、Q2-37、Q2-56、Q2-66D、Q2-66M、Q2-68。全部入口、暗色链接、实际位置、Cindy 对照和弹窗参数见 [新图册索引](../specs/q2-workbench/ux/index.md)。
- 默认展示确定性本地样例主态；另有 empty/loading/error/unconnected 与亮暗切换。事件、SSH、邮件有本机数据时仍保持未连接；PDF 预览不可用。所有操作仅更新 React 内存或提示预览结果，不调用宿主、模型、脚本、网络服务或产品存储。
- 设置使用真实 SettingsShell；自动化使用真实 CollectionShell 列表与详情；任务使用真实 AppShell/AppSidebar/ConversationWorkspace/AppWorkbar，右侧显示 owner 工作面。控件为 antd，设置行和分组及 DiffView 来自现有产品组件。场景数据没有进入平台包。
- 预览数据归 8 个 owner 包的 gallery；平台新增通用图册启动模块与类型，仅解释字段、分组、表格、差异、页签和弹窗。它们不注册产品路由、surface、RPC 或持久化接口，不包含 owner 标识或业务分支。
- 新增 `packages/topos-app/vite.gallery.config.ts`，只运行组件图册，不装配开发宿主。启动：`pnpm --filter @topos/app exec vite --config vite.gallery.config.ts`，端口 5187，编辑后手动刷新。Vite 的工作区原样 HTML 不经过 React 前导注入，因此纯图册配置关闭 HMR；已根据本地 Vite/React 插件实现核对，不改产品开发配置。owner HTML 通过 Vite 的工作区静态入口打开，具体 URL 已列入索引。
- 已删除旧 `specs/q2-workbench/ux/*.html` 共 12 张独立稿，功能规格中的旧稿引用改为新索引。没有改产品页面行为、能力代码、manifest、依赖或锁文件；没有提交。

### 参照与本轮边界

已查看 Cindy 的 scheduled-dark、settings-general-dark，以及设计包场景 049 亮暗图；专用工作面的结构来自对应 renderer 源码，未声称存在其专用实机截图。设置导航 260px、阅读轨道 920px；SSH 公钥弹窗 640px；自动化编辑框 760px；技能差异工作面 560px。主题直接消费当前产品 token 与 antdTheme，不复制色表。

当前只是 UI 初稿，尚无真实能力接线。壳导航提供工作上下文，内容与操作为本地预览；对真实执行、保存、发送、安装和连接没有成功结论。

### 本轮检查

```sh
# 下述同一包集合分别执行 typecheck 与 lint
pnpm --filter @topos/app --filter @topos/plugin-terminal --filter @topos/plugin-development --filter @topos/plugin-side-inquiry --filter @topos/plugin-automation --filter @topos/plugin-ssh --filter @topos/plugin-document-workshop --filter @topos/connector-netease-mail --filter @topos/plugin-learning typecheck
pnpm --filter @topos/app --filter @topos/plugin-terminal --filter @topos/plugin-development --filter @topos/plugin-side-inquiry --filter @topos/plugin-automation --filter @topos/plugin-ssh --filter @topos/plugin-document-workshop --filter @topos/connector-netease-mail --filter @topos/plugin-learning lint
pnpm --filter @topos/plugin-acceptance exec vitest run test/package/platform-plugin-ownership.test.ts test/package/plugin-no-platform-path.test.ts test/package/plugin-cross-package-boundary.test.ts
node ./node_modules/@fantasticit/sumi/dist/bin.js run check
```

- 9 个受影响包 typecheck/lint 已通过；后续只复跑有代码变化的 app 包。没有跑全仓测试。47 条定向边界用例通过；本轮 Sumi 检查返回 `PASS check#r20261127062753971-d8aa47`，tier=delta，无 next。
- 12 个入口的内嵌 JSON、唯一场景 id、12 个弹窗引用和单文件行数静态核对通过；每张入口少于 500 行。owner HTML 只含样例和图册启动 URL，没有另画的壳。
- Vite 多入口打包退出 0，实际编译 12 个入口和真实组件；临时结果位于 `/tmp/q2-gallery-build`，没有入仓。多入口构建使用仓库根作为输入根，并将 React 解析绑定到 app 已声明的安装目录，避免根包未声明 React 导致的去重解析失败。既有大分块与预览 SDK eval 提示未在本切片修改。
- 类型检查初次发现共享 UI / surface API 编译产物落后于已同步源码；仅运行 `pnpm --filter @topos/plugin-ui-api --filter @topos/ui build` 刷新本地产物，未修改这两个包的源码或依赖。
- 已运行一次 Impeccable 静态检测；其紧凑字号提示改为产品字号 token。该检测不作为视觉验收。

### 待指挥浏览器审阅

沙箱启动 Vite 返回 `listen EPERM 127.0.0.1:5187`；Ego Lite 返回 `Failed to start ego lite`。没有提权或重复尝试同一阻塞。**未取得浏览器渲染截图，不能将打包/类型通过当作亮暗与窄窗视觉通过。**

请在可监听端口的环境启动图册，逐张检查亮暗、1280px/窄窗、设置和集合滚动、自动化条件字段、SSH 公钥弹窗、失败保留编辑、键盘焦点与 Esc。指挥审阅通过后再进行真实能力接线；本轮没有新的产品方向待裁决。

## 界面初稿第一轮返工（2026-11-27）

本节覆盖上节已经作废的 `@fs` HTML / 专用配置入口说明。常规入口与全部相对 URL 见 [更新后的图册索引](../specs/q2-workbench/ux/index.md)。

- 开工执行 boundary confirm；尝试 `git merge --ff-only codex/desktop-ux-v6` 时 ORIG_HEAD.lock 无写权限而退出。只读确认当前 HEAD 已为 `866fbbeac`，未再次尝试写 git 元数据。
- 修改前逐张查看 Q2-15 至 Q2-26 的亮暗截图，共 24 张，均为全白。`report.tsv` 24 条记录均为 React preamble 错误；对应场景顺序为邮件、绑定、脚本、事件、Git、工作区、文档、技能、追问、SSH、偏好、终端。
- 根因是 owner HTML 通过 `/@fs/` 原样提供，未经过 Vite React 的 HTML 前导注入。改为 app 内 `gallery/surface-design-preview.html` 加载本包入口，按通用 glob 装入 owner JSON。原 owner HTML 与专用 Vite 配置移除；无需平台认识插件名称，不改普通 `vite.config.ts`。
- 控制条改为右下角紧凑浮动面板，提供本地样例说明、场景、状态、主题。根容器与侧栏保持整个视口高度；设置层不再额外下移 42px。
- 中文任务/工作区名称明确接入真实壳；移除样例中的不透明可见身份。设置语义图标由图册声明补齐，集合选中态改为中性底与正文色。
- 终端仍位于真实任务的右侧工作面；按通用 fill 数据让输出区伸展，收紧工作面间距、删除集合 600px 最小高度，避免少量条目把表格撑成整屏。
- 公共组件修复只有 `SettingsShell.tsx` 一处初始焦点策略：首个按钮 → 搜索输入。新回归用例先因返回按钮获得焦点而失败，修后验证打开焦点、Esc 退出和原入口焦点恢复。测试明确清理此前挂载的设置根，排除前一条脏草稿弹窗的在途状态干扰。
- 图册 Modal 初始焦点交给首个编辑字段或主操作；保留键盘 focus-visible，不禁用正常键盘焦点样式。图册输入不调用真实能力或存储。

### 验证

```sh
pnpm --filter @topos/app typecheck
pnpm --filter @topos/app lint
pnpm --filter @topos/app exec vitest run test/app/composition/settings-registration.test.tsx test/app/composition/settings-contribution-navigation.test.tsx test/gallery/surface-design-render.test.tsx
pnpm --filter @topos/plugin-acceptance exec vitest run test/package/platform-plugin-ownership.test.ts test/package/plugin-no-platform-path.test.ts test/package/plugin-cross-package-boundary.test.ts
# 在 packages/topos-app 目录，复用常规配置构建当前 HTML 入口
node --input-type=module <<'JS'
import { build } from 'vite';
await build({ configFile: 'vite.config.ts', build: {
  outDir: '/tmp/q2-review-build', emptyOutDir: true,
  rollupOptions: { input: 'gallery/surface-design-preview.html' },
} });
JS
node ./node_modules/@fantasticit/sumi/dist/bin.js run check
```

常规构建与静态导入链核对已通过；构建的既有大分块/SDK eval 提示不在本切片修改。12 个场景的 24 种主题挂载及编辑焦点用例与公共设置/导航回归合计 30 条；边界 47 条。本轮 9 个受影响包 typecheck/lint 均退出 0，3 个定向测试文件共 30 条通过；不跑全仓测试。数据仍留 owner gallery，平台无插件特判；不改依赖或锁文件、不提交。

新版浏览器截图仍需指挥重截；构建和 jsdom 不证明 1280×800 的像素、窄窗、原生材质或真实桌面行为。未新增产品方向待裁决，本轮没有真实能力接线。

本轮最终 Sumi：`PASS check#r20261127070457253-0738b7`，tier=delta，退出 0。5 条 info 来自集成分支的既有受保护文件，本切片未修改。Impeccable 静态检测为 0 anti-patterns、1 条圆角 advisory；该提示不等于视觉验收。12 个唯一场景与索引入口再次静态核对通过。

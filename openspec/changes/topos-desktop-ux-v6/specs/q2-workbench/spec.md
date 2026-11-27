# Q2 开发工作台与自动化：功能规格与 UX 初稿

状态：功能规格按 design.md 的指挥裁决执行；能力层进展见切片回执。本轮真实组件 gallery 初稿待审阅。范围为 G08、G10–G12、G19–G21、G37、G56、G66、G68，共 11 个差距单元；G66 分文档与邮件两个子流程。日期：2026-11-26。

## 设计依据与范围

边界已执行 `boundary confirm openspec/changes/topos-desktop-ux-v6/design.md`。遵守 design.md 末尾第二阶段用户裁决：本机闭环优先；Webhook、在线 PR/MR、邮件账号与 SSH 远端连接均保持未连接，仅保留本机配置与未来契约。SSH 的公钥检查、配置草稿属于本机能力，连接探测、远端安装、隧道不在本期运行验收内。BYOK 模型可由用户现有来源提供，不等于产品托管服务。

证据根：下文 `C/` 指 `/tmp/topos-cindy-ux-reference/apps/desktop/src/`，`V/` 指 `/Users/custw/.codex/visualizations/2026/11/26/01a217be-d968-7693-9c3e-0554bec6c431/meyli-topos-ux-v6/`。Cindy 源码是机制依据，截图只证明布局可见，不证明后端能力可用。没有对应实机截图的面板注明“源码推导”，不得宣称像素对等。

已对照 `home-dark.png`、`scheduled-dark.png`、`settings-personalization-dark.png`；已查看 V/assets/v6/frames/light-049.png、dark-049.png。读取 V/assets/v6/overlays.js 的 schedule 字段及 app.js 导航装配。旧绿色颜色被 R0 中性裁决覆盖。原场景 048/049 仅覆盖自动化列表/创建；其余 Q2 是新增子场景，使用本规格的 Q2 标识，不冒充 routes.csv 已有编号。

### 视觉与交互合同

- 操作型界面。侧栏 260px、行高 36px；设置阅读轨道最大 920px、边距 32px；组标题 16px、行名 13px、说明 12px、行内边距 16px、组圆角 12px。工作台采用列表/内容/检查器分栏，不把所有功能塞进设置。
- 实现时所有标准控件使用现有 antd 薄封装与主题 Provider；HTML 初稿因自包含、不联网，使用原生语义控件模拟 antd 尺寸，不引入第二套产品组件。这是交付媒介差异，不是实现选型变更。
- 初稿每张支持 `?scheme=dark` / `?scheme=light` 和系统主题，`?state=empty|loading|error|main`；顶栏为设计审阅工具，不进入产品。主态是配置/编辑界面，不编造已经成功执行的结果。
- 初稿不读取磁盘、账号、密钥或运行命令；可编辑值仅存在页面内存。没有真实连接时始终显示未连接。涉及未来行为的预览仅切换设计状态，不显示假终端输出、假差异、假邮件或模型产物。
- 430px 窄窗导航转横向，分栏转顺序内容（列表→详情），正文和操作不丢失，不用折叠隐藏运行进度。键盘 Tab 可抵达可用动作，禁用动作旁提供原因；表单必填与出错焦点回到对应字段。减少动态效果时无位移；减少透明时实底；初稿默认实底无动效。
- 无数据/加载/失败各有独立反馈；运行态由服务端单一枚举派生，不以“有输出”判成功。默认正常项不重复贴成功标记；动作与证据降一级，差异与输出独立滚动。

## 共用契约、作用域与数据边界

本节是**拟新增合同**，不是现有 API 清单。实施前由 owner 对照真实公开入口冻结签名。现有可复用点：`packages/topos-plugin-contract/src/process-capability.ts`（声明受控进程）、`derived-session-declaration.ts`（派生会话声明）、`packages/topos-plugin-automation/src/node/run-target.ts`（真实运行跳转）、`packages/topos-plugin-skill/src/document-control.ts`（单正文基于 revision 编辑）。现有进程声明不等于已有 PTY 双向流；现有正文编辑不等于多文件原子应用。

```ts
// 通用平台合同：不出现任何具体插件标识或领域分支。
type Scope = { workspaceId: string; sessionId?: string };
type ResourceRef = { authorityId: string; resourceId: string; revision?: string };
type Mutation = { requestId: string; expectedRevision: string };
type Availability = { state: 'available' | 'unavailable' | 'unconnected'; reason?: string };
type StreamEvent<T> = { operationId: string; generation: string; sequence: number; data: T };
interface InteractiveProcessPort {
  open(
    input: Scope & {
      grantId: string;
      executableId: string;
      cwd: ResourceRef;
      columns: number;
      rows: number;
      requestId: string;
    },
  ): Promise<{ handle: string; generation: string }>;
  write(handle: string, generation: string, data: Uint8Array): Promise<void>;
  resize(handle: string, generation: string, columns: number, rows: number): Promise<void>;
  signal(handle: string, generation: string, kind: 'interrupt' | 'terminate'): Promise<void>;
  close(handle: string, generation: string): Promise<void>;
  // 订阅由公开事件桥承载 data/exit/closed，带序号、输出丢失标记和流量确认。
}
interface ResourceLeasePort {
  acquire(
    input: Scope & { resource: ResourceRef; purpose: 'read' | 'write' | 'retain' },
  ): Promise<{ leaseId: string }>;
  release(leaseId: string): Promise<void>;
  inspect(resource: ResourceRef): Promise<{ busy: boolean; retainReasons: string[] }>;
}
interface OpenTargetPort {
  open(
    input: Scope & { resource: ResourceRef; target: 'system' | 'embedded' },
  ): Promise<Availability>;
}
```

1. 身份从已认证 control 上下文取得，不信任界面传入 userId。所有 workspace/session/resource 都校验当前用户访问权限；资源授权和实际文件身份在写入前重验。远端 authority 不转成本机路径。
2. 每个插件仅通过自己的 storage API 保存记录，不拼 `users/<uid>`、不读另一个插件根目录。跨插件只走 manifest 声明的 peers。平台只装配通用能力，插件标题、路由、设置贡献由 manifest 提供；桌面壳只承担系统选择器、凭据交互与本机进程实现。
3. 持久化记录统一带 `schemaVersion, id, revision, createdAt, updatedAt`；写入使用 CAS，操作带 requestId，重试不重复创建。密钥仅存凭据引用，输出和来源正文按用户明确选择保存；设置修改落盘失败回滚可见值并保留草稿。
4. 通用长操作 `queued → running → succeeded|failed|cancelled`，另有 `interrupted`（宿主重启后未确认终态）、`skipped`（明确未执行）。服务返回终态及 reason，所有视图消费同一事实；取消请求先标 cancelling，再等进程树/调用真正收口。禁止将中断推定成功或自动重放副作用。
5. 新增公开协议字段按既有主/次版本门禁；插件自有 control 版本独立演进。必要的新包/依赖由指挥统一处理 lockfile，本设计不更改它。

### 传输、错误与写入确认补充

- PTY 的 TypeScript 端口在进程内使用 Uint8Array；过公开 JSON 桥时使用 `{encoding:'base64',bytes}`，宿主校验解码限额，输出经过流式 UTF-8 解码再投射 `{kind:'data',text,truncated}`。生命周期事件为 `{kind:'exit',exitCode:number|null,signal:string|null}`、`{kind:'closed',reason}`，沿用 operationId/generation/sequence。尺寸用正整数 columns/rows，非法尺寸拒绝；编码、输出丢失与缓冲上限是公开合同的一部分。
- 对同一进程只有 owner 的活租约可 write/resize/signal；只读观察者只能订阅。`subscribe({handle,generation,afterSequence})` 返回有界事件流及可恢复游标，`ack({handle,generation,sequence})` 释放传输窗口。环形缓冲已丢失时发显式 gap，不无限重放或缓存。关闭/退出后新写入返回 PROCESS_CLOSED；旧代返回 STALE_GENERATION，不重试到新进程。
- 通用可恢复错误投射为 `{code,retryable,reason,action?}`；身份失效/越界为 ACCESS_DENIED，前提过期为 REVISION_CONFLICT，能力缺席为 CAPABILITY_UNAVAILABLE。错误原因是用户可理解的状态，内部路径、命令秘密或原始异常不直接成为界面说明。网络适配不存在返回 unconnected，不当作短暂连接错误自动退避重试。
- 文件事务的取消边界必须可观察：prepare/validate 阶段可取消且不发布；commit 开始后先查询结果再接受下一次操作。幂等回执保留 requestId 与最终 resource revision；请求超时不能推导未执行。恢复从 owner 的事务日志判定，不由界面重新执行保存命令。

### 跨组接口矩阵

| 提供方 → 消费方                             | 提案与不变量                                                                                          | 缺席时                           |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------- |
| Q1 任务组织 → Q2                            | `task.inspect/relocate` 返回 scope、revision、busy；移动须先获得会话与资源租约，Q2 不自行修改任务归属 | 保留当前工作区，禁止移动         |
| 通用进程公开端口 owner（host/node-api）→ Q2 | 上述交互流及既有受控批处理；不同窗口共用宿主 owner，不以 React 卸载杀进程                             | 终端不可用，脚本不运行           |
| 开发工作台 → 自动化                         | peers：`repository.inspect`、`resource.acquire/release`；不传可任意执行的命令模板                     | 本地非 Git 脚本仍可用            |
| Q5 生命周期 → Q2                            | 真实任务引用、可恢复终态、归档/删除事实、运行占用查询；使用既有 S6 结构化终态并对齐 Q5 后续裁决       | 暂停依赖该任务的自动化，不造目标 |
| Q4 浏览器/打开服务 → Q2 G37                 | 通用 OpenTargetPort 的 capability 可用性；网页与本地文件分开授权                                      | 系统打开仍可用，嵌入选项不可用   |
| 技能来源 owner → 学习插件                   | peers：`skill.proposal.snapshot/preview/apply`（见 G68），来源 revision 与目标 CAS                    | 可读提案，应用禁用               |
| 文档制作 → 文档渲染 owner                   | peers：`document.render` 返回受控资源引用、页数、可用性；不获取缓存物理路径                           | 保留源文件编辑/保存，不伪造预览  |
| Q7 服务适配 → Q2                            | Webhook、在线仓库关联、邮件、SSH 的可用性查询；本期只返回 unconnected，无监听器/连接重试              | 本机草稿与手工操作继续可用       |

## G08 工作区资料、任务移动、隔离目录与安全点

**用户价值与归属**：在多个项目间明确工作位置，隔离开发改动并找回安全点。宿主拥有通用工作区名称、图标资源与目录授权；任务移动通过 Q1 公开操作。Git、隔离目录、分支与安全点由新开发工作台插件拥有，可复用既有开发执行插件的公开能力，不能把仓库知识写进 host/app。

**Cindy 机制**：`C/main/projectInfoCore.ts` 读写项目资料并验证规范化目录；`main/createProjectFromTask.ts`；`main/worktree/resourceSafety.ts` 对真实路径/托管身份做双重检查；`resourceLock.ts`、`runtimeLeases.ts`、`liveSessionRefs.ts` 保护并发引用；`recyclePolicy.ts` 区分等待与永久阻断；`main/git-snapshot/gitSnapshotCoordinator.ts` 有界捕获且记录缺口；`gitRepoWriteQueue.ts` 串行 Git 写。Topos 不照搬其目录布局或数值上限。

**数据与作用域**：宿主 `WorkspaceProfile {workspaceId,name,iconResource?,directoryGrantRef,revision}`；插件 `ManagedCheckout {id,workspaceId,repositoryRef,baseRef,branchRef,rootRef,leaseRefs,state}`、`Savepoint {id,checkoutId,anchorRef?,treeDigest,includedPaths,excludedReasons,gapReason?}`。插件私有记录存储，文件留在授权目录。跨会话共享隔离目录要计真实占用；不承诺本机多用户角色权限，角色/邀请属服务范围而保持未连接。

**入口与状态机**：设置→工作区→资料；任务位置菜单→移动；任务检查器→开发→隔离目录/安全点。`unbound → inspecting → ready|not-repository|denied`；创建 `preparing → attached|failed|cancelled`；回收 `requested → waiting-for-release → archiving → removed|blocked`；恢复 `previewing → confirming → restoring → restored|conflict`。不自动初始化用户目录为 Git 仓库。

**失败、取消与降级**：脏目录先列出将保留/覆盖/排除的范围；运行中、引用未释放、符号链接身份变化均阻断回收；归档校验失败保留原目录。取消创建只清理本次拥有的临时资源；取消恢复不继续写。自动安全点失败写 gap，不声称可回退。缺 Git 仍可编辑工作区资料；缺权限可重新选择目录；磁盘不足保留源与恢复记录。远程项目不映射成本机工作区。

**接口**：`checkout.create/inspect/release`、`savepoint.preview/create/restore` 均插件公开 control；restore 输入 expectedTreeDigest 与 requestId。Q1 提供 task.relocate，Q2 提供资源保留理由给存储管理；通用宿主不接触分支或安全点字段。

**行为验收**：① 两会话引用同目录时关闭一个不能回收；② 创建途中取消不删除用户原目录；③ diff 预览后目录被替换则拒绝恢复且不写；④ 捕获排除文件时明确保留缺口；⑤ 任务运行中移动被拒且归属未改变；⑥ 缺 Git 时工作区资料保存仍成立；⑦ 两窗口同时回收只有一次归档/删除。

**实现任务/拟文件**：host `src/workspaces/profile.ts`（通用资料）；开发插件 `src/node/checkout-store.ts`、`resource-leases.ts`、`savepoint-service.ts`、`surface/WorkspaceDevelopment.tsx`；Q1 任务移动由 owner 接线；对应 `test/node/checkout-lifecycle.test.ts`、`savepoint-conflict.test.ts`。新包建议 `packages/topos-plugin-development/`，发布清单由指挥纳入。UX：Q2-08，[真实组件 gallery 初稿](ux/index.md)。

## G10 交互式终端与 shell 选择

**用户价值与归属**：在当前任务授权目录内直接交互，支持输入、尺寸变化和中断。新终端插件拥有会话标签、终端设置与界面；公开受控进程端口提供 PTY，不把插件标识写入平台。node-pty/xterm 等候选需要依赖裁决，见问题 1。

**Cindy 机制**：`C/main/terminal/ptyManager.ts` 按 owner 管进程、按代重启、批量输入；`shellResolver.ts` 枚举本机可用 shell；`renderer/features/right-sidebar/plugins/terminal/TerminalTabBody.tsx` 重挂视图不重建 PTY，关闭标签才 dispose，远端任务明确不可用。Cindy 的 node-pty/Electron 实现不能直接用于 Tauri。

**数据与作用域**：`TerminalDescriptor {id,workspaceId,sessionId,cwdRef,shellId,ownerLeaseId,state,exit?}`；shell 偏好按当前本机用户持久化，目录只存 grantRef；进程 handle/generation 与交互输出仅内存，有界滚动缓冲（建议 256 KiB，需实现压测），不保存历史命令/环境秘密。宿主重启可恢复标签但显示进程已结束，不假装保活。

**入口与状态机**：任务检查器→终端→新建终端；设置→插件→终端设置。`empty → authorizing → starting → running → exited|failed|disconnected`；用户中断保留 shell；终止释放 owner；重启产生新 generation、丢弃迟到输出。切任务只切展示，旧任务进程不串入新任务。

**失败/取消/恢复**：目录撤权立即关闭对应进程树并给出原因；启动失败保留标签和重试入口；输出超上限显示已截断且支持暂停渲染，不能无限积压。write/resize 不得作用到旧代。关标签在有前台作业时明确确认终止；宿主关闭统一释放，窗口重挂只转移视图订阅。缺 PTY 或 shell 则显示不可用，保留系统终端打开授权目录路径；命令输出监视器不能作为交互终端替代品。

**接口与验收**：消费 InteractiveProcessPort，shell `list/resolve` 由插件经受控探测实现。① 输入与输出 UTF-8 分块不破坏中文；② resize 到合法尺寸后程序收到变更；③ 切标签不再 spawn；④ 关闭 owner 杀掉其进程树、不影响另一 owner；⑤ 旧 generation 输出不进入重启页；⑥ 从远端 authority 打开必拒绝；⑦ 中断与退出码取真实进程事件。

**实现任务/拟文件**：`packages/topos-plugin-node-api/src/interactive-process.ts`、host `src/process/interactive-process.ts`；新 `packages/topos-plugin-terminal/src/node/{sessions,shell-catalog}.ts`、`src/surface/TerminalPanel.tsx`；`test/node/sessions.test.ts`、`test/node/terminal-stream.test.ts`。桌面壳仅必要原生 PTY 适配。UX：Q2-10，[真实组件 gallery 初稿](ux/index.md)。

## G11 改动审查、暂存、提交与在线关联

**用户价值与归属**：将文件变化、暂存内容和提交结果放在同一工作面，避免提交未经检查的内容。开发工作台插件拥有本地 Git；既有仓库连接器通过 peers 拥有服务专有 PR/MR 语义，平台不识别品牌或分支规则。

**Cindy 机制**：`C/main/git-review/statusReader.ts`、`stageOps.ts`（原始差异与 index OID 重验、禁止隐式三方合并）、`commitOps.ts`（正常 hooks/GPG）、`renderer/features/right-sidebar/plugins/review/`；Git 写与安全点共用仓库队列。在线事件机制另见 `main/scheduler-host/webhook/github.ts`，本期不接入。

**数据与作用域**：`ReviewSnapshot {repositoryRef,headOid,indexDigest,workingDigest,files,capped,revision}`；`DiffSelection {snapshotRevision,pathRef,hunkIds}`；`CommitReceipt {requestId,commitOid,completedAt}`；`AssociationDraft {repositoryRef,url?,availability:'unconnected'}`。快照按仓库授权引用，差异短期内存；提交回执与关联草稿存插件私有区，不保存凭据。

**入口与状态机**：任务检查器→改动审查；工作区→开发。`reading → clean|changed|conflicted|failed`；写 `validating → queued → staging|committing → succeeded|failed|unknown`。成功必须来自 Git 回执，不以按钮消失判定。PR/MR 标签固定未连接，无徽章、数量或远端状态。

**失败/取消/恢复**：预览后文件/index 改变→STALE_SNAPSHOT，保留选择并重新读取，不静默套用；二进制/超大差异只显示元数据，不允许片段暂存；丢弃改动要先给可恢复安全点与覆盖范围。取消提交只能请求终止，若结果不确定重新查询 HEAD/requestId，不自动重试提交。hooks 或签名失败保留提交说明与暂存区，不允许跳过 hooks。缺 Git 说明安装要求，其他任务功能照常可用。

**接口与验收**：`repository.status/diff/stage/unstage/discard/commit`，写入带仓库 lease、snapshotRevision、requestId。① 外部进程修改 index 后暂存被拒；② hooks 失败没有成功回执、保留草稿；③ 连点提交不产生重复提交；④ 文件重命名/删除/冲突分别可见且不会误暂存其他文件；⑤ 未连接在线服务时无法创建/推送 PR；⑥ 本地提交与安全点写入互斥；⑦ 丢弃预览外的文件不被改动。

**实现任务/拟文件**：开发插件 `src/node/{repository-status,repository-mutations,repository-write-queue,diff-selection}.ts`、`src/surface/RepositoryReview.tsx`、`test/node/{stale-review,commit-hooks}.test.ts`；连接器仅新增 availability/association-draft control，具体路径由 owner 确认。UX：Q2-11，[真实组件 gallery 初稿](ux/index.md)。

## G12 侧边追问、后台工作与协作观察

**用户价值与归属**：围绕一段证据独立追问，保持主任务上下文清晰；观察真实后台工作。新侧边追问插件拥有来源引用与派生会话；后台工作/协作状态消费现有插件公开观察端口，不扫描转录猜状态、不增加平台特判。

**Cindy 机制**：`C/renderer/features/right-sidebar/plugins/side-chat/SideChatTabBody.tsx` 有关闭、归档、提升为独立任务的生命周期；`pendingSideChat.ts` 控制未创建草稿；`background-tasks/listSessionTasks.ts` 与主对话保持同一终态派生；`subagents/SubagentsBody.tsx` 展示运行与对话。

**数据与作用域**：`Inquiry {id,parentSessionRef,source:{messageRef,range,digest},childSessionRef?,returnRef?,state}`；来源是用户选取的固定快照，不默认复制全会话或文件。当前用户/工作区范围持久化，追问独立运行身份；`Observation {runRef,outcome,cursor}` 只读。转为独立任务后仍保留来源关系。

**入口与状态机**：消息选择→侧边追问；任务检查器→追问/后台工作。`draft → creating → ready → running → settled|failed|cancelled`；回流 `selecting-result → confirming → linked`。用户显式“引用到任务”才回流，只填主输入草稿，不自动发送或写主任务文件。

**失败/取消/恢复**：无模型/来源失效时保留草稿并指向配置/重选；创建取消不留孤儿，已创建任务取消采用真实运行停止端口。关面板不等于删会话，存在运行时提供继续后台/停止选项；主任务归档暂停新追问，已有追问可只读；主任务删除先处理保留引用。跨用户/切工作区后旧订阅失效。缺观察依赖时仅相应标签不可用，已保存追问仍可读。

**接口与验收**：派生会话声明 + `inquiry.create/promote/return-reference`；通过 peers 获取公开 outcome。① 原任务继续运行时追问可独立取消；② 来源消息被改写后不偷换来源摘要；③ 回流只创建一次输入草稿、不会发出模型请求；④ 协作终态与主对话一致；⑤ 切 scope 不回播旧数据；⑥ 关闭未创建草稿不创建会话。

**实现任务/拟文件**：新 `packages/topos-plugin-side-inquiry/src/{control,inquiry-store}.ts`、`src/surface/SideInquiryPanel.tsx`、`test/inquiry-lifecycle.test.ts`；现有观察插件新增必要的 peer-only 只读 control。UX：Q2-12，[真实组件 gallery 初稿](ux/index.md)。

## G19 脚本自动化与前置检查

**用户价值与归属**：确定性工作直接运行脚本；前置检查决定是否有必要执行，减少无效模型调用。扩既有自动化插件，不新增宿主脚本业务。触发方式（时间/手动，未来事件）与执行方式（模型/脚本）正交。

**Cindy 机制**：`C/main/scheduler-host/script-runner.ts` 有环境白名单、输出/协议帧上限与能力 broker；`pre-run-hook.ts` 约定退出 0 放行、2 跳过、其他失败且 POSIX 先语法检查；`renderer/features/scheduler/components/PreRunPluginFields.tsx` 候选只包含已批准的检查能力，缺失的已保存候选不被悄悄替换。Cindy 未配置超时表示不限时；Topos 建议显式有限默认，须在 UI 明示，不冒充机制相同。

**数据与作用域**：`execution = {kind:'agent',...}|{kind:'script',executableRef,args:string[],cwdRef,timeoutMs,envRefs,grantRevision}`；`precheck? = {providerRef|scriptRef,timeoutMs,onError:'block'|'continue'}`；`RunRecord {operationId,executionRevision,status,precheckOutcome,exitCode?,signal?,truncated,outputRef?}`。脚本与参数分开存，shell 语法仅在用户显式选择 shell 时使用；环境只引用授权项，无宿主完整环境。自动化定义与运行记录沿用插件私有存储和现有调度窗口去重。

**入口与状态机**：自动化→新建/编辑→执行方式“脚本”→前置检查；详情→立即运行/记录。`scheduled → checking → skipped|blocked|dispatching → running → succeeded|failed|cancelled|interrupted`；前检语法错误是 blocked，绝不解释成合法 skip；脚本退出 2 默认失败，只有前检 2 才是跳过。

**失败/取消/恢复**：建议前检 30 秒、整轮 10 分钟为可见可改默认（本产品新默认，不从原型搬运）；必须正整数并限制合理最大值，UI 禁止无限；取消/停用/删除等待进程树和 broker 调用收口；删除后旧 grant 失效。缺执行器、目录授权过期、前检 provider 被卸载→阻断并给修复路径，不降级为模型执行。默认 onError=block；继续须用户显式选，记录选择与失败原因；权限/身份失效永远不能 continue。

**接口与验收**：`automation.execution-capabilities`、`automation.run/cancel`；执行能力通过受控进程、可选前检 peers 提供，脚本不能绕过审批。① 前检 0/2/其他码产生运行/跳过/阻断；② 语法错误返回 2 仍判错误；③ 无模型时脚本可运行；④ 输出超上限仍正确等待真实退出；⑤ 停用时杀进程树且不再投递；⑥ 重启将未确认运行标 interrupted，不重放；⑦ 权限失效时即使 onError=continue 也不能放行。

**实现任务/拟文件**：现有自动化 `src/types.ts`、`task-doc.ts`（版本迁移保留旧 agent 默认）、`src/node/{script-runner,precheck,execution-admission}.ts`、`src/surface/ScriptExecutionFields.tsx`；`test/node/{script-runner,precheck-cancellation}.test.ts`。拆文件守 ≤500 行。UX：Q2-19，[真实组件 gallery 初稿](ux/index.md)，承接 049。

## G20 Webhook 事件触发（本期未连接）

**用户价值与归属**：未来外部事件到达后触发已配置流程；本期让用户明确依赖与保留本机草稿。自动化插件拥有筛选草稿，独立服务适配拥有接收、验签、撤销。平台不理解供应商事件类型，不开本地监听端口。

**Cindy 机制**：`C/main/scheduler-host/webhook/ingress.ts` 先验签，再提取固定元数据、筛选/去重/限流/入队，正文不落任务；`remote.ts` 从服务器取得地址并主动长连，存在 lastReceivedAt、账号额度和撤销状态。不是只多加一个触发下拉项就具备服务。

**数据与作用域**：本期 `WebhookDraft {id,automationId,adapterRef?,eventFilters,revision,availability:'unconnected'}`，没有 endpoint URL、密钥、接收计数或伪造时间。未来 `EventEnvelope {sourceRef,deliveryId,type,receivedAt,metadata,schemaVersion}` 与 `EndpointLease {id,revision,status,credentialRef}`；作用域绑定当前用户和自动化，撤销 tombstone 高于重连配置，事件去重键为 sourceRef+deliveryId。

**入口与状态机**：自动化→触发方式→外部事件→本机配置。当前仅 `draft/unconnected`，可保存草稿，不可启用该触发。未来拟 `provisioning → active → suspended|revoked|failed`，adapter 没有 capability 时不得转换 active。

**失败/取消/恢复与降级**：服务不存在是未连接，不显示一直加载/重试；草稿保存失败保留编辑值；取消只丢当前编辑，不撤销另一版本配置。未来验证失败、重复、过滤、过期签名均不触发；撤销后即使重连队列里有旧事件也拒收。本期保留时间触发和手动运行。不得自动替用户启动自托管接收服务。

**接口与验收**：`trigger-adapter.availability`、未来 `provision/revoke/subscribe`；Q7 拥有服务合同与验签，Q2 只消费白名单元数据。① 保存草稿不打开网络端口；② 未连接不能创建可运行事件触发；③ 刷新仍无接收 URL/计数；④ 切换回时间触发不会丢失另一触发草稿；未来测试清单为验签、去重、撤销竞态、离线重连，本期不声称覆盖。

**实现任务/拟文件**：自动化 `src/webhook-draft.ts`、`src/surface/WebhookTriggerFields.tsx`、`test/webhook-draft.test.ts`；Q7 未来适配路径未确认，不创建服务工程。UX：Q2-20，[真实组件 gallery 初稿](ux/index.md)。

## G21 模板、持续/绑定任务与归档联动

**用户价值与归属**：从可信模板建立自动化，可每次新建、持续复用或绑定已有任务；归档后不悄悄复活任务。自动化插件拥有模板/绑定，任务 owner 通过 peers 提供生命周期；在线 PR 跟进本期未连接。

**Cindy 机制**：`C/renderer/features/scheduler/components/TemplateGallery.tsx`、`TemplateParamForm.tsx`；`BoundSessionCard.tsx` 持久任务由执行器回写 targetSessionId，手工绑定另有选择器，生命周期由主进程解析；`main/scheduler-host/restore-target.ts`、`restore-target.desktop.ts` 负责目标恢复。不能根据卡片显示名推测目标可运行。

**数据与作用域**：`Template {id,sourceRef,digest,parameterSchema,executionDraft}`；`TaskBinding = {kind:'new'}|{kind:'persistent',targetRef?}|{kind:'existing',targetRef,expectedRevision}`；`BindingState {active|paused-archived|missing|denied,reason}`。模板是用户本机导出或随包可溯源资产，没有则空目录，不复制演示模板；应用固定摘要后生成独立自动化 id。绑定按同用户工作区授权，跨工作区不得靠裸 sessionId 调用。

**入口与状态机**：自动化→从模板创建；编辑→运行方式；目标卡→打开/解除绑定。`template-selected → validating-parameters → draft → saved`；绑定 `unbound → resolving → active → paused-archived|missing|denied`。本产品默认目标归档后暂停；用户恢复任务并重新启用自动化后才可运行，不照搬 Cindy 的自动恢复说明。

**失败/取消/恢复**：模板 schema/摘要过期保留用户填写并要求重选；已有任务忙碌则跳过本轮并记录原因，不向运行中强塞输入。删除目标保留断链记录，明确重新绑定；暂停不丢日程与运行历史。取消创建不创建目标会话，persistent 首次执行成功取得目标后 CAS 回写，重复触发只能绑定一次。缺生命周期接口不启用复用模式，新建模式仍可用。

**接口与验收**：`template.list/instantiate`、`binding.inspect/set/unset`；与 Q5 对齐归档/删除订阅、引用保留和 CAS。① 归档目标后自动化暂停且不创建替代任务；② 同时触发 persistent 仅一个目标；③ 模板更新不静默改变已保存任务；④ 无模板时空态可从空白创建；⑤ 目标权限撤销后不得执行；⑥ PR 跟进卡保持未连接且无远端成功记录。

**实现任务/拟文件**：自动化 `src/node/{template-store,binding-resolver,binding-lifecycle}.ts`、`src/surface/AutomationBindingFields.tsx`、`test/node/binding-lifecycle.test.ts`；任务 owner 新 peer-only 生命周期投影（具体文件由 Q5 冻结）。UX：Q2-21，[真实组件 gallery 初稿](ux/index.md)，承接 048/049。

## G37 终端偏好、链接打开、代码智能与兼容设置

**用户价值与归属**：尊重用户默认打开方式，明确当前代码智能是否可用。终端插件拥有 shell 偏好，app 只消费通用 OpenTargetPort；代码工具插件拥有语言服务器注册/探测。供应商兼容策略留模型适配，不成为平台“静默重试”开关。

**Cindy 机制**：`C/renderer/components/settings/TerminalShellSection.tsx` 保留不可用的旧选项并可恢复自动；`LinkOpenSection.tsx` 将外部网页和本机网页分开，默认点击与临时打开分开；`LspBetaCell.tsx` 仅新会话注入、按 TypeScript 项目探测；`SilentEncryptedRetryCell.tsx` 是特定协议兼容开关，不能盲目复制到 Topos。

**数据与作用域**：`TerminalPreference {shellId:'auto'|string}` 属当前本机用户；`OpenPreference {web:'system'|'embedded',localHtml:'system'|'embedded'}` 属用户偏好；`CodeIntelligence {workspaceRef,providerRef,enabled,available,reason,configRevision}` 属代码工具插件。系统可用 shell/打开器为即时探测不当作安装承诺；恢复默认删除 override，不写重复默认值。

**入口与状态机**：设置→个性化→链接打开；插件→终端/代码智能→设置，导航标题来自贡献。`reading → ready → saving → ready|failed`；代码智能 `disabled → probing → available|missing-runtime|unsupported-project|failed`。设置未来新任务生效的地方显示生效边界，不改变正在运行会话的工具集。

**失败/取消/恢复/降级**：显式 shell 消失保留原值，提示使用自动选择并展示实际 fallback；不静默重写偏好。危险 URL scheme 拒绝；localhost 地址不是无条件信任，打开页不自动获得浏览器操作授权。嵌入能力缺席可临时用系统打开，保留原偏好；LSP 缺工具链只说明安装要求、不联网安装。Cindy 同等 LSP 后端完整工具范围在当前专项中未逐项确认，按问题 3 收敛首期；兼容开关保持“当前不适用”，无无效 Switch。

**接口与验收**：`shell.list`、`open-target.availability/open`、`code-intelligence.probe/configure`。① 删除 shell 后可见不可用选项与实际使用者；② 保存失败值回滚、草稿可重试；③ 外部网页偏好不影响本地 HTML；④ 未授权协议不能传到系统；⑤ 非支持项目不贡献 LSP 工具；⑥ 旧运行不热变工具，新运行使用新配置；⑦ 没有相关模型适配时不出现可保存的兼容开关。

**实现任务/拟文件**：终端插件 `src/node/preferences.ts`、`src/surface/TerminalSettings.tsx`；app `src/shared/open-target-policy.ts`（通用）及个性化偏好；新代码工具插件 `src/{readiness,configuration}.ts`、`src/surface/CodeIntelligenceSettings.tsx`；测试放各包镜像目录。UX：Q2-37，[真实组件 gallery 初稿](ux/index.md)。

## G56 SSH 本机配置与公钥管理（连接未开放）

**用户价值与归属**：先准备正确的主机与公钥配置，清楚知道何时才可连接。新 SSH 执行插件拥有配置、信任记录和未来远端执行适配；本期仅本机配置、公钥检查与生成能力设计，不执行 SSH 探测、远端安装或同步。桌面壳提供凭据选择/系统密钥交互，不拥有远端业务。

**Cindy 机制**：`C/main/remote-ssh/index.ts` 管连接池和独立主机指纹存储（不改用户 known_hosts），并有安装/升级准入；`ssh-keys.ts` 默认只读公钥，生成是显式写操作，安装公钥命令让用户自己执行；`renderer/components/settings/SshKeySetupDialog.tsx` 分选密钥与显示安装命令两步。Topos 不复制其在 ~/.ssh/config 插 Include 的副作用。

**数据与作用域**：`HostDraft {id,label,hostname,port,username,identityRef?,revision}`、`PublicKeyInfo {resourceRef,algorithm,fingerprint,agentLoaded}`、未来 `TrustRecord {hostRef,port,algorithm,fingerprint,acceptedAt}`。只保存在插件私有配置；私钥不可回传 webview、不可写日志。用户显式导入 OpenSSH 配置时只读解析已授权文件，第一期不展开未授权 Include/命令。没有实测握手就没有主机指纹，不造 trusted 标记。

**入口与状态机**：插件→SSH→设置，任务执行位置只在未来 adapter available 时增加远端项。当前 `empty → editing → validating-local → saved/unconnected|invalid`；公钥生成 `confirm-path → generating → ready|failed|cancelled`。未来才允许 `resolving → verifying-host → authenticating → installing → ready`，主机指纹变化须显式阻断，不能“一键忽略”。

**失败/取消/恢复/降级**：缺 ssh-keygen 可选择既有公钥，缺 agent 说明未加载但不假定密钥错误；同名目标已存在不得覆盖。取消生成清理本次临时文件不删既有密钥。草稿字段有 host/端口/用户名校验；命令片段和代理命令不作为普通字段执行。未来 remote root 是 ResourceRef authority，不能由 `path.join` 拼成本机路径。当前连接按钮禁用并说明未连接，不循环重试。

**接口与验收**：本期 `ssh-config.list/save/remove`、`public-key.list/inspect/generate`；未来 `remote-executor.availability/connect/disconnect`、`host-trust.confirm`（指纹必须来自真实握手）。① 保存主机不产生连接请求；② 公钥检查不读取私钥正文；③ 同名密钥生成拒绝且原文件不变；④ 未授权 Include 不读取；⑤ 初稿/产品没有伪造主机指纹；未来验收另列指纹变化、取消安装、版本不兼容与远端断连。

**实现任务/拟文件**：新 `packages/topos-plugin-ssh/src/node/{host-drafts,public-keys,readiness}.ts`、`src/surface/{SshSettings,SshKeySetup}.tsx`、`test/node/public-keys.test.ts`；未来传输与执行适配本期不接线。UX：Q2-56，[真实组件 gallery 初稿](ux/index.md)。

## G66 本地文档制作与邮件预览

### G66-D 本地文档制作

**用户价值与归属**：从明确输入得到可审查、可保存的本地文档。扩既有文档相关插件或新增本地制作插件，渲染仍由既有文档渲染 owner 提供 peers，不在平台写文件格式规则。首期范围推荐 Markdown/HTML 源编辑与实际可用 PDF 预览/导出；Office 多格式完整对等未确认，见问题 2。

**Cindy 机制**：`C/main/doc-tools/docsOutputWriter.ts` 用 cwd 绑定隔离子进程重验最终路径/授权，处理 FILE_EXISTS 与不支持原子发布；`htmlPdfRenderer.ts`、`pdfInspector.ts` 提供专门能力；`main/maker-host/plugins/builtin-plugins.ts` 仅说明装配存在，不证明所有编辑子能力可复制。

**数据与作用域**：`DocumentDraft {id,workspaceId,sourceRefs,format,bodyRef,baseRevision,outputGrantRef?,state}`、`RenderJob {id,inputDigest,state,outputRef?,failure?}`。源草稿存插件私有区；最终文件只写用户授权工作区；渲染缓存属于渲染插件，不泄露物理缓存根。预览无任意脚本、无默认网络访问。

**入口与状态机**：任务检查器→文档；工作区文件→制作副本/编辑。`empty → editing → generating? → previewing → review → saving → saved|conflict|failed`；模型生成需真实模型与用户操作，无模型仍能手工编辑。输入变更立即使旧预览失效，不把上一稿图当当前结果。

**失败/取消/恢复/降级**：源/模型失败保留草稿；取消终止生成/渲染作业，迟到结果不能覆盖新稿。覆盖目标必须预览与 revision 重验；路径被替换时停止，不对新目录补写。无渲染器时可保存源格式，导出 PDF 禁用并指向插件配置。不支持格式明确只读，禁止“保存成功”但内容未变。

**接口与验收**：`document-draft.create/update/preview/save`，render peers，publish 使用 expectedRevision/requestId。① 生成取消后保留手工编辑且不发布迟到文件；② 目录授权后被替换阻断保存；③ 重名文件默认不覆盖；④ 无渲染器仍可存源文件；⑤ 预览不能发起任意网络/脚本；⑥ 更新正文使旧预览不可当作当前稿。

**实现任务/拟文件**：制作插件 `src/node/{draft-store,render-peer,atomic-publish}.ts`、`src/surface/DocumentWorkshop.tsx`；渲染 owner 增加必要的 peer-only 资源返回；`test/node/{publish-conflict,render-cancel}.test.ts`。UX：Q2-66D，[真实组件 gallery 初稿](ux/index.md)。

### G66-M 邮件预览与本机草稿

**用户价值与归属**：在任务中查看经授权的邮件材料，整理本机回复草稿。扩既有邮件连接器/展示插件；账号读取与实际发送属于外部服务，本期未连接，不做样本收件箱或“已发送”回执。

**Cindy 机制**：`C/renderer/features/right-sidebar/plugins/mail-preview/index.tsx` 注册面板；`MailCardBody.tsx` 绑定 owner/session/callId，沿 supersededBy 查同账号同草稿最新版本，远端/本机卡隔离；`MailConversationView.tsx` 处理阅读会话。本次未确认其所有附件、发送撤销、富文本子能力，不承诺全量复制。

**数据与作用域**：`MailDraft {id,workspaceId,sessionId?,accountRef?,sourceRef?,to,cc,subject,body,revision,state:'local-draft'}`；有真实导入才出现信件正文，不自动扫描系统邮件。账号/附件授权另存资源引用，不保存密码。无 accountRef 草稿仍可编辑；draftId 相同不能跨账号解析内容。

**入口与状态机**：任务检查器→邮件；本机草稿 `empty → editing → saving → local-draft|failed`，账号固定 unconnected。未来读取/发送独立 `authorizing → loading → ready`、`confirming-send → sending → sent|failed|unknown`。不能将保存本机草稿映射成发送。

**失败/取消/恢复/降级**：保存冲突保留当前编辑并展示合并入口；切账号隔离旧卡/订阅；取消编辑不发送。本期可复制草稿正文到系统邮件应用，自行操作，界面不记录发送成功。附件格式/大小/HTML 净化需实施专项确认，未确认部分不显示无效动作。

**接口与验收**：`mail-draft.list/read/save`、`mail-provider.availability`；未来 `mail-provider.preview/send` 由邮件 owner 提供，审批另行进入真实授权路径。① 本机保存无网络；② 缺账号时发送不可用且草稿保留；③ 切用户不展示上个用户草稿；④ superseded 引用不能越账号；⑤ draft CAS 冲突不覆盖。拟文件：既有邮件能力中 `src/local-drafts.ts`、`src/surface/MailPreview.tsx`、`test/local-drafts.test.ts`（实际包内路径实施前确认）。UX：Q2-66M，[真实组件 gallery 初稿](ux/index.md)。

## G68 从会话或本地来源整理技能、审查与应用

**用户价值与归属**：把选定经验生成可复用提案，经用户审阅再安装，避免模型直接覆盖已有技能。新学习插件拥有来源快照、生成和待审提案；技能 owner 拥有最终校验、版本与原子应用。学习插件不接收目标物理目录、不跨插件写文件。

**Cindy 机制**：`C/main/learn-host/index.ts` 接来源与实际模型；`evidence.ts` 有界取证；`staging.ts` 私有持久 staging、扫描/冻结/剥除未审查条目；`apply.ts` 文件切换与 registry 一致、失败回滚、保留旧版备份；`renderer/features/learn/LearnReviewPanel.tsx` 基于 proposalFingerprint 重读差异，只在确认后应用。Topos 不复制其写其他应用技能目录/符号链接行为。

**数据与作用域**：`LearningProposal {id,workspaceId,sourceRefs:[{resourceRef,range,digest}],modelRouteSnapshot,targetRef?,baseRevision?,proposalDigest,reviewedDigest?,files:[{relativePath,contentRef,digest}],state}`。来源只取用户选定会话范围/授权本地文件/本地技能快照；线上目录未连接。提案正文留学习插件私有存储，目标快照经 peers 返回。敏感项先列排除清单，不自动纳入密钥/环境文件；建议最多 100 文件、总计 5 MiB、单文本 1 MiB 为新设计限额，实施验证后调整。

**入口与状态机**：任务菜单→整理为技能；技能详情→从来源改进；技能页→待审提案。`selecting → capturing → generating → validating → awaiting-review → applying → applied`；分支 `failed|cancelled|discarded|conflict`。用户逐文件查看，应用绑定当前审阅的完整集合与 digest；修改提案会清空 reviewedDigest，必须重新审阅。

**失败/取消/恢复/降级**：无模型保留来源选择并引导配置，不生成假提案；取消生成杀运行并隔离迟到文件，已完成的提案跨重启保留。应用冲突不覆盖，提供重新对比或另存独立技能；应用提交点之前可取消，提交后返回真实回执，不能显示取消但已安装。失败必须要么完整旧版、要么完整新版，审查集合严格等于安装集合。缺技能 owner 可审阅/导出本机提案，应用不可用；不因缺依赖直接写目标目录。

**拟 peer 合同**：

```ts
// 以下方法仅放在技能插件公开 control，调用者在 manifest 声明依赖。
// targetRef 是不透明引用；快照/文件数据经公开载荷传递，不暴露存储路径。
type ProposalFiles = readonly { path: string; body: string; digest: string }[];
// skill.proposal.snapshot({targetRef?}) -> {targetRef?,revision?,files,limits}
// skill.proposal.preview({targetRef?,baseRevision?,files,proposalDigest})
//   -> {reviewToken,proposalDigest,baseRevision?,changes,excluded,expiresAt}
// skill.proposal.apply({requestId,reviewToken,proposalDigest,expectedRevision?,files})
//   -> {resourceRef,revision,receiptId,previousRevision?}
// preview token 同时绑定当前用户/作用域/目标/完整文件集合；apply 再验数据和 CAS。
```

现有 `document-control.ts` 只编辑本地主正文，不能直接复用成多文件 install。实现必须先由技能 owner 增加事务与恢复日志，再由学习插件接线；返回 previousRevision 表示真实可恢复版本，不代表已经自动回滚。

**行为验收**：① 来源范围之外的消息不进入模型请求；② 模型产出路径穿越/符号链接被拒；③ 审阅后提案改动使 apply 失败；④ 目标被外部修改触发 conflict 且原数据不变；⑤ 文件发布/登记故障回滚且重启可恢复；⑥ 双击应用只一个回执；⑦ 放弃清理提案、保留来源和目标；⑧ 卸载技能 owner 后不跨边界写目标；⑨ 重启中断生成不重放、待审提案仍可读。

**实现任务/拟文件**：新 `packages/topos-plugin-learning/src/{control,proposal-store,source-snapshot,proposal-validation}.ts`、`src/node/generation.ts`、`src/surface/LearningReview.tsx`；技能 owner `src/{proposal-control,proposal-transaction,proposal-recovery}.ts`；镜像 `test/{proposal-cas,proposal-rollback,reviewed-set}.test.ts`。UX：Q2-68，[真实组件 gallery 初稿](ux/index.md)。

## 分期任务、验证与交付回执

1. 冻结公共合同与 manifest 依赖：进程/资源引用必须通用；开发、终端、侧边追问、SSH、学习等域逻辑不进入平台；不能为赶切片将依赖环或边界守卫放宽。先明确新增包发行与 dependency/optionalDependency，再改组合根。
2. 本机批处理与自动化：先 G19 状态和取消保护、G21 目标生命周期；模板无资产则为空。与 Q5 共同确认归档事实。Webhook 只草稿。
3. 本机开发：G08 资源租约→G11 仓库写队列与 CAS；依赖裁决后实现 G10；G37 偏好/代码智能分 owner。SSH 保持未连接。
4. 会话/内容：G12 有界来源与独立取消；G66 本机源文档与草稿；技能 owner 事务先行，再 G68 学习生成与审阅。
5. 接线与验收：每项测试从真实 control/manifest 入口走到用户可观察结果，不只测内部函数。核心用 Vitest、镜像 test/src、`@/` import；关键运行终态/恢复走受影响 BDD；对并发 CAS、取消后迟到事件、原子应用各作一处手工变异。不得断言文案/颜色代替行为。

本轮只设计：未运行产品测试、构建、typecheck/lint；未改变产品运行行为。只在本目录落地 spec、问题单与自包含 HTML。按本轮更具体的“只写上述目录”，没有另写 slices/q2.md；本节承担设计交付回执，不宣称实现回执。静态交付检查、视觉检查结果详见 `ux/index.md`。未来需要的真机点：PTY/输入法/复制粘贴/调整尺寸/进程树退出，系统打开与目录授权，Git hooks/签名、文件身份竞态，密钥选择交互，渲染器隔离、原生滚动/窄窗与亮暗主题。初稿审阅通过后才能开始产品实现。

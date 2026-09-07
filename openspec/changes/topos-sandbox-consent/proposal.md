## Why

> [!IMPORTANT]
> 本 change 中 A8 的审批日志，以及 B1/B2 的路径同意账本与授权折叠，现由
> [`topos-approval-security-center`](../topos-approval-security-center/) 接管。实现只保留一条统一的
> 审批策略、规则与审计链；本文其余沙箱边界与单次提权裁决仍然有效。

用户的原话是判据，不是抱怨：

> 我的意思**不是删掉档位，沙箱是有存在的意义的**，但是不能拦截我让他做的操作。现在**写用户路径、帮用户起服务**等等都跑不起来。

> 各种环境变量配置是不现实的，用户要的是**开箱即用**……对应的什么 runtime、令牌、shell 等用户都不会设置，**你应该自主侦测，尽可能启用**。

档位没错。错的是**围着档位长出来的三层额外拦截**——它们上游（`deepseek-ai/deepseek-harness`，下称 DSH；本仓的 Windows 启动器就是它的一个包，沙箱设计本来就是照它做的）**一层都没有**。三条各自独立，各自都足以让「帮用户做点事」当场失败：

### 1. 工具面的工作区边界**不看模式**，选到底也解不开

`tools/guard.ts:98-102` 把这条写成了明文裁决：「两者刻意不合并：合并之后 `danger-full-access` 会顺手把工具面的工作区边界也解开……**本函数放行不等于边界放行**」。后果实测过（本轮用 `dist` 直接调工具验证）：

```
完全访问档 + Write 到工作区外：{"code":"path-outside-workspace","ok":false,…}
完全访问档 + Read  工作区外：{"code":"path-outside-workspace","ok":false,…}
```

**读也拦。** 而 DSH 的同一层（`packages/fs/fs-sandbox/src/index.ts:8-10`）第一句就是「**Reads pass through untouched: every mode permits reading**」，写那一层（同文件 `:126-148` 的 `checkedTarget`）三个分支干净：`danger-full-access` → `return target` 不设防，`workspace-write` → 落在 `writableRoots(policy)` 之内即放行，`read-only` → 拒。**模式就是边界，没有第二道。**

更要命的是 `writableRoots` 的内容差异（`packages/sandbox/sandbox/src/roots.ts:52-55`）：DSH 的 `workspace-write` = `[workspaceRoot, '/tmp', os.tmpdir()]`，而且**文件工具与 bash 共用这一个函数**（该文件头：「so "the write tool cannot write /tmp but bash can" asymmetries cannot arise between them」）。本仓 `exec/sandbox.ts:270-281` 的 `writableRootsFor` 只喂给沙箱那条路，`Write`/`Edit` 从来不读它（`tools/guard.ts:112-114` 明写）——**这正是那个上游用一个函数消灭掉的不对称，我们原样长了出来。**

### 2. 越界之后**没有任何自救通道**

本仓有审批协议（`protocol/requests.ts:132-138` 的 `PermissionRequest`，带 `path.outside` 与路径字段）、有边界判定器（`topos-host/src/boundary.ts:34-46`）、有挂起与应答（`request-hub.ts`）、有界面卡片（`ComposerAnswer.tsx:65-104`）。**四件都在，连起来却是空转**：`loop/pipeline.ts:214-227` 在工具执行**之前**问完，`allowed-once` 之后照常执行——然后工具自己的 `guardWorkspacePath` 再拒一次。用户点了「允许一次」，结果一个字节都没动。

DSH 的自救通道是**工具入参**（`packages/shell/tool-bash/src/index.ts:259-269`、`packages/fs/tool-fs/src/sandbox.ts:59-73`）：装了受限后端时，`bash` / `write` / `edit` 的 schema 上多出 `sandbox_permissions`（枚举 `['workspace-write','danger-full-access']`）与 `justification` 两个字段。被拒时结果里带两行标记（`packages/sandbox/sandbox/src/escalation.ts:71-86`）：

```
[sandbox: file access denied under <mode> mode]
[sandbox: escalation available — retry this exact command once with sandbox_permissions … the approval prompt asks the user]
```

模型**同一轮**原样重试一次并附一句理由 → `approveEscalation`（同文件 `:157-189`）按顺序判：严格变宽 → 有审批服务 → 有 agent → `ctx.approval.request` 弹给用户 → `allowed-once` 就把那个更宽的模式**盖在这一次调用上**。这就是「一次获批的提权重试是一次带更宽策略的新调用」的落地形态，一行都不神秘。

工具描述里连行为纪律都写死了（`tool-bash/src/index.ts:82-92`）：「Attempting a command the sandbox may deny is safe and expected」「escalate immediately in the same turn」「**Do not detour through chat to ask permission first**」「Never escalate speculatively」「A rejected escalation is final for that command」。

**本仓一个字都没有。** `tools/bash.ts:179-188` 的 schema 只有 `command` 与 `timeoutMs`；`prompts/41-mode.md` 说的恰好相反——「第一次被拒之后不要再试第二种写法」。我们教模型的是**放弃**，上游教的是**按规矩要一次**。

### 3. 起不了服务：`Bash` 只有前台一条路

DSH 的 `bash` 有 `run_in_background`（`tool-bash/src/index.ts:256-258`，描述原文「**No timeout applies**」）→ `ctx.jobs.start({... run: () => { const proc = ctx.shell.start(...); return { cancel, done, readOutput } } })`（`:349-378`）→ 当场返回 job id，`job_output` 读增量、`job_kill` 停掉。沙箱那一层同样有 `start()` 分支（`bash-sandbox/src/index.ts:116-144`），受限与不受限两条路都支持长驻。

本仓 `tools/bash.ts` 只有 `runner.run()` 一条前台路，缺省 120 秒超时（`:62`）。作业面 `createJobManager` **全仓零调用者**（`topos-windows-runnable/tasks.md:254` 自己记着）。**「帮用户起个服务」在结构上不可能**——不是配置问题，是没有这条路。

### 4. 环境表：我们把「开箱即用」自己关掉了

DSH 的子进程环境是 `scrubbedParentEnv()`（`packages/subprocess/subprocess/src/index.ts:60-66`）：**整份 `process.env`，去掉名字像凭证的（`/KEY|PASSWORD|SECRET|TOKEN/i`，`:44`）与 `DSH_*`**。注释原话：「`PATH`, `HOME`, locale, and proxy variables survive, **so child CLIs run normally**」。

本仓走的是反向的白名单（`node/agent-env.ts:512-514`），于是必须自己去把 `PATH` 探回来（`:331-345` 的 `probedPathDirs`、`:195-201` 的 `POSIX_RUNTIME_DIRS`、`:141-147` 的六个 runtime 名字），探出来的东西再用 `TOPOS_RUNTIMES` 告诉模型。**这些探测代码全部是白名单自找的债**，而且永远补不齐：`npm` 的 cache 落点、`nvm`/`pyenv`/`cargo` 的 shim、`JAVA_HOME`、公司代理——一个都不在表里。`topos-windows-runnable/tasks.md:264-268` 已经如实记着结论：「**npm 在受限模式下装不了东西**」。

用户说「你应该自主侦测，尽可能启用」。**最彻底的自主侦测就是别把父进程环境扔掉**——D10 管的是凭证，不是 `PATH`。这一条本仓自己在 `topos-windows-runnable` D-W4 里已经论证过一次（「砍掉它们**不换来任何安全收益**」），只是当时只放开了几个键。

---

## Intent

**保留三档模式。补上上游有而我们漏掉的四条通路，删掉上游没有而我们自己长出来的两道多余拦截。** 判据是一句话：

> 沙箱决定**这次运行的默认边界**；用户的一次点头决定**这一次调用的边界**。除此之外，工具面不得有第二套自己的边界。

---

## Scope

**在范围内**：模式解析的时机与粒度、工具面边界与模式的关系、提权（escalation）通路、后台作业、受限进程环境表、与之相关的提示词与工具描述、环境变量开关的清理。

**不在范围内**：网络管控与资源配额（独立接缝）、容器/microVM 后端、协议主版本变更（本 change 的协议改动全部是次版本增补）、Windows 原生启动器本身。

---

## Approach

### A. 照抄上游（我们漏了，补上即可）

| #   | 上游做法                                                                                                                                                                     | 源码位置（DSH master）                                                                                                                      | 本仓现状                                                                                                                                                                                                                                             |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | 不受限时**直接 spawn 原命令行**，与受限路共用同一份 executor（继承），env / 超时 / 输出上限 / spill 一字不差；留痕挂在结果上（`result.sandbox = { mode, denied: false }`）   | `packages/shell/bash-sandbox/src/index.ts:88-94`（`run`）、`:116-119`（`start`）                                                            | **缺**。`tools/bash.ts:377` 直接 `assertConfinedPolicy` → 抛 `SANDBOX_MODE_NOT_CONFINABLE` → `loop/failure.ts:55` 判 `never-ran` → **整轮终止**。已实测复现。另有 agent 正在补这条分支，见「与并行改动的关系」                                       |
| A2  | **模式与工作区根逐调用解析**（`ctx.sandboxPolicy.resolve({ session })`），会话覆盖是会话日志上的 `sandbox/mode` 事件，`effective = fold(events) ?? 部署默认`                 | `packages/sandbox/sandbox-policy/src/index.ts:135-142`、`session-mode.ts:33-38,52-58,69-71`                                                 | **半个**。`resolveSandboxPolicy` 优先级对（`exec/policy.ts:56-67`），但**一次运行只解析一次**（`composition/tools.ts:341-351`），`ToolContext.policy` 此后冻结；`sessionMode` 字段有、**零生产者**。于是「跑到一半批准一个更宽的策略」在结构上做不到 |
| A3  | 文件工具的边界**就是**模式：`danger-full-access` 不设防、`workspace-write` 按 `writableRoots(policy)`、`read-only` 拒；**读一律放行**；bash 与 fs 共用同一个 `writableRoots` | `packages/fs/fs-sandbox/src/index.ts:126-148`、`packages/sandbox/sandbox/src/roots.ts:52-55`                                                | **反的**。`guardWorkspacePath` 不看模式、读写同拦（`tools/guard.ts:146-174`），且与 `writableRootsFor` 是两套判定                                                                                                                                    |
| A4  | **提权是工具入参**：`sandbox_permissions` + `justification`，只在装了受限后端时出现在 schema 里；拒绝结果自带 escalation 提示行；`approveEscalation` 五步 fail-closed        | `packages/sandbox/sandbox/src/escalation.ts:28-41,71-86,157-189`；`tool-bash/src/index.ts:259-269,330-339`；`tool-fs/src/sandbox.ts:87-108` | **完全没有**。审批链路各段都在但**接不上**（`loop/pipeline.ts:214-227` 批准之后工具照样自己拒）                                                                                                                                                      |
| A5  | 后台作业：`run_in_background` → `ctx.jobs.start`，无超时，`job_output` / `job_kill`                                                                                          | `tool-bash/src/index.ts:256-258,349-378`、`background.ts:17-27`                                                                             | **缺**。`createJobManager` 零调用者                                                                                                                                                                                                                  |
| A6  | `workdir` 是**每次调用的入参**（相对路径按会话工作区解析）                                                                                                                   | `tool-bash/src/index.ts:255`、`:144-156`                                                                                                    | **缺**。cwd 恒等于 `context.policy.workspaceRoot`（`tools/bash.ts:396`）                                                                                                                                                                             |
| A7  | 子进程环境 = 父环境 − 凭证形状的名字 − 自家命名空间                                                                                                                          | `packages/subprocess/subprocess/src/index.ts:44,60-66`、`bash-local/src/index.ts:196`                                                       | **反的**（白名单 + 自己探测），见 Why §4                                                                                                                                                                                                             |
| A8  | 审批**进会话日志**：`approval/asked` / `approval/decided` 成对、log-only、可重放                                                                                             | `packages/interaction/user-approval/src/index.ts:41-57`                                                                                     | **缺**。裁决只活在 `createApprovalGate` 的闭包数组里，运行结束即 GC；帧 buffer 也不落盘                                                                                                                                                              |
| A9  | 解析出的策略**进模型可见的运行时上下文**（`sandbox:policy`，order 110），并随请求快照记进模型历史                                                                            | `sandbox-policy/src/index.ts:38-52,112-123`                                                                                                 | **半个**。`prompts/41-mode.md` 只在只读时说话，且说的是「别再试」；两档可写时模型不知道自己的根在哪                                                                                                                                                  |
| A10 | `sessionId` **参与策略**：workspace 的 ACE 按工作区常驻复用，每个「活会话 × 工作区」另给一个随机私有临时目录与可撤销 SID                                                     | `packages/sandbox/sandbox-local/src/index.ts`（`materializeAclGrant`）、`packages/sandbox/sandbox/src/index.ts:44-51`                       | 本仓 `sessionId` 明写「**只用于遥测归因，不参与策略生成**」（`exec/sandbox.ts:77`）。效果上由那个 runner 自己实现（D-W2/D-W6），**结果对但契约缺一句**——换后端时这条会静默消失                                                                       |

### B. 上游没有、要我们自己设计的

**B1 · 「每个新路径问一次、记住本会话」**——上游**没有这个东西**，必须说清楚。上游的审批策略只有两档（`user-approval/src/index.ts:88-95`：`'ask' | 'never'`），**连「总是允许」都没有**；它的「记住」发生在**模式**这一层：用户经 `/permission` 选一个 preset → 写一条 `permission/preset` + 一条 `sandbox/mode` 会话事件（`permission-presets/src/index.ts:44-52`），此后整个会话（含重启后重放）都按这个模式跑。

也就是说，用户裁决的那条「点头之后本会话该路径不再问」，是**上游模式粒度与我们路径粒度之间的第三条路**。它更贴用户诉求（不必为写一个 `~/x` 就把整台机器交出去），代价是我们要自己扛两样上游不用扛的东西：

- **一份会话级的路径同意账本**，且它必须是**会话日志上的事件**（`consent/path`，log-only、按 `fold` 取），否则重启/重放之后同意就没了，而「模型可见即已记录」也守不住；
- **每次调用把账本折进策略**。这直接要求 A2（逐调用解析）先做完——`ToolContext.policy` 今天是运行期常量，往里塞一个会变的集合等于埋一个「同意在下一次运行才生效」的坑。

**判据（防止它退化成安全剧场）**：同意的键是**规范化后的真实路径前缀**（先 realpath 再词法规范化，复用 `scope/paths.ts`），不是模型给的字符串；一条同意只在**这条会话**内有效；作用域是「这个前缀之下」而不是「这一个文件」（否则 `npm install` 要点几百次）；同意进会话日志，界面上要列得出来、撤得掉。

**B2 · 内核沙箱与会话同意的对齐**。内核沙箱的策略在**进程启动那一刻定死**，跑起来加不了可写路径。好消息是本仓命令类工具**每次调用起一个新进程**（`tools/bash.ts:392-399` → `node/process-runner.ts:94` 的 `spawn`，无持久壳，已核实），所以本次批准的路径**下一次调用就带得上**。落地形态：把会话同意的路径折进 `SandboxPolicy.extraWritableRoots`——那个字段今天有定义、有校验、**零生产者**（`exec/sandbox.ts:61-76`），这是它的第一个真实用户。

> 注意上游**根本没有 `extraWritableRoots`**（`roots.ts:52-55` 就是全部）。这是本仓自己加的口子，此前一直悬空；B1 给了它一个理由，也给了它一个必须守住的边界（不得是文件系统根，`exec/sandbox.ts:248-255` 已有）。

**B3 · 长驻进程的进程组**。A5 要落地，`topos-windows-runnable/tasks.md:269-276` 那条欠账就绕不过去了：超时/中止**只杀直接子进程**。前台跑 30 秒的命令还能忍，一个后台起的服务被「杀掉壳、孙进程照跑」是必然事故。要 `detached: true` + `kill(-pid)`，并且同时补一条「我们死它也死」的链（bwrap 有 `--die-with-parent`、Windows runner 有 kill-on-close job、**Seatbelt 什么都没有**）。

### C. 删掉（我们自己长出来的，上游没有）

**C1 · `topos-host/src/boundary.ts` 的命令文本正则**。`:121-123` 的 `looksDestructive`、`:167-169` 的 `looksLikeBulkDelete` 是**对 shell 命令文本做风险分类**——`topos-sandbox` D1 的原话是「这是安全剧场」，`tools/bash.ts` 文件头还专门写着「本文件**没有**任何理解命令意图的代码……将来也不该有」。它在另一个文件里长出来了。DSH 一处都没有：边界由沙箱强制，审批挂在结构化的穿越点上。

**C2 · 工具面那道与模式无关的工作区边界**（Why §1）。它不是「多一层保险」，它是**让审批变成空转的那一层**。删掉之后 `Write`/`Edit`/`Read` 的边界由 A3 接管，`read-only` 仍然一个字节都写不了。

### D. 环境变量：只留「部署方要压制」的，其余删

用户裁决：「只要插件启用，就启用功能」。逐条过（清单见本 change 的调查记录）：

- **该删**：`TOPOS_CONTEXT_AUTO_COMPACT`（`host-capabilities.ts:45` + `run-wiring.ts:135`，唯一一个 opt-in 的能力开关。压力**一直在检测**，检测到了却不折叠，除非用户配一个他不会配的变量——这正是用户点名的自相矛盾。改为：装了 `@topos/plugin-context` 就 `auto`）；`TOPOS_VISION_*` 三件套（视觉插件已退役，只剩注释）；`TOPOS_WINDOWS_SHELL_EXE`（`run-driver.ts:103` 注释里的幽灵变量，全仓无人读，清理任务标了已完成但没落地）。

  > **`TOPOS_CONTEXT_AUTO_COMPACT` 已删（连同 `capabilityOptedIn`，它没有别的调用者）。** 落地形态比"装了插件就 `auto`"更准一格：**侦测判据是模型档案里的 `contextWindow`**——自动压缩的触发点是 `阈值 × 上限`，上限不知道时这个数算不出来，而上限不知道时整块本来就不装（`pressure.ts` 同样要 `limitTokens`），所以"退回 `notify`"在结构上不存在。用户那一档搬进桌面配置的 `autoCompact`（缺省开，只有显式 `false` 才算关），读走 `desktop.settings`，写走新方法 `desktop.remember-auto-compact`。

- **该留**（部署方压制某个能力，是正当接口）：`TOPOS_WORK` / `TOPOS_SUBAGENT` / `TOPOS_WORKFLOW` / `TOPOS_SKILL_INSTALL` / `TOPOS_DESKTOP_THEME`（`capabilityEnabled`，opt-out，缺省全开——**已经符合「开箱即用」**）；`TOPOS_SANDBOX_MODE` / `TOPOS_SANDBOX_ENFORCEMENT` / `TOPOS_SHELL` / `TOPOS_WINDOWS_CONFINE_EXE`（信任根，不能靠猜）；`TOPOS_HOME` / `TOPOS_USER` / `TOPOS_WORKSPACE` 与模型端点那一组（CLI 的唯一配置入口）。
- **该澄清不该删**：`TOPOS_TEAM` 是**团队名不是开关**（`session-team.ts:70`、`runtime.ts:858`）。host 侧已把它从 `HOST_ENV_KEYS` 摘掉并留了注释（`host-capabilities.ts:18-25`），**CLI 的 `ENV_KEYS` 里还并排放着**（`config.ts:45`）——同一个坑等着被再踩一次。
- **侦测已经做了、不该再要开关的**：`resolveAgentShell`（Windows 三级候选 + 系统自带 5.1 兜底）、`buildAgentProcessEnv` 的 runtime 探测、`selectSandbox` 的 `'auto'`、功能探针（`exec/probe.ts`）——这几条**本来就没有额外开关**，属于做对了的部分。真正的缺口在别处：`topos doctor` 既不报 runtime 也不报壳（`topos-doctor/src/node/collect.ts:37-59` 只探端点/沙箱/技能），用户跑 doctor 看不到「这台机器上 node 在哪」，而模型看得到。

---

## What Changes

- **`exec/policy.ts` / `composition/tools.ts`**：策略从「一次运行解析一次」改为**逐调用解析**；`ToolContext` 上换成一个策略解析器（或把 `policy` 变成读时求值），`sessionMode` 补上真实生产者（会话日志上的 `sandbox/mode` 事件）。
- **新增会话事件**（协议次版本增补，旧端经逃生舱忽略）：`sandbox/mode`（会话模式覆盖）、`consent/path`（本会话已同意的路径前缀）、`approval/asked` + `approval/decided`（审批审计）。三者一律 **log-only、不进模型转录**、由 `fold` 取最后一条。
- **`tools/guard.ts`**：删掉与模式无关的工作区边界（C2），改为「模式 → 可写根 → 包含判定」一条链，且**读一律放行**；`writableRootsFor` 成为 `Bash` 与 `Write`/`Edit` 的**同一个**来源。
- **`tools/bash.ts` + `tools/fs-write.ts` + `tools/fs-edit.ts`**：schema 增加 `sandbox_permissions` + `justification`（仅在装了受限后端时出现）；拒绝结果带 escalation 提示行；新增共享的 `approveEscalation`（严格变宽 → 审批服务 → 弹给用户 → 盖在这一次调用上）。`Bash` 另增 `workdir` 与 `run_in_background`。
- **`node/agent-env.ts`**：改为「父环境 − 凭证形状名字 − `TOPOS_*`」的擦除式基底，显式键在其上覆盖；`TOPOS_RUNTIMES` 保留（它是给模型的事实广播，不是开关），但探测代码可大幅收缩。
- **`loop/failure.ts`**：`read-only-mode` 从死路刹车名单里**移出**——有了提权通路，「再试一次」不再恒定失败（重试形态从「换一种写法」变成「按规矩要一次」）。`RUN_FIXED_FAILURE_CODES` 随之可能整条退休。
- **`prompts/41-mode.md`**：由「只读时说别再试」改为**三档都说话的运行时上下文节**（当前模式 + 可写根 + 提权怎么要），对齐上游 `sandbox:policy`。
- **`topos-host/src/boundary.ts`**：删掉命令文本正则（C1）；`path.outside` 那条判定保留，但改为**喂给同意账本**而不是喂给一个执行不下去的审批。
- **界面**：盾牌菜单**保留**（档位没删）；新增「本会话已同意的路径」列表与撤销；审批卡片增加「本会话内不再问这个位置」。
- **`work/job.ts` / 作业面**：`createJobManager` 接上真实调用者（`run_in_background` 的落点），补 `job_output` / `job_kill` 两个工具与进程组收尾（B3）。
- **环境变量**：按 D 逐条删/留/澄清。

## Impact

- **改**：`packages/topos-core/src/{exec/policy.ts,tools/{guard,bash,fs-write,fs-edit}.ts,composition/tools.ts,loop/failure.ts,node/agent-env.ts,work/job.ts,session/types.ts,protocol/*}`、`packages/topos-core/prompts/41-mode.md`、`packages/topos-host/src/{boundary,run-driver,run-wiring,host-capabilities}.ts`、`packages/topos-cli/src/commands/{config,runtime}.ts`、`packages/topos-app/src/{ComposerAnswer,ComposerPermission,app-state}.tsx|ts`。
- **不改**：三档词汇表、四个后端、分类器、探针、`enforcement` 报告——`topos-sandbox` D1–D9 一条都不推翻。本 change 推翻的只有一条**没写进 design 的隐含裁决**：「工具面另有一道与模式无关的边界」。
- **测试面**：`test/tools/sandbox-mode-gate.test.ts`（11 例）、`test/exec/extra-writable-roots.test.ts`（19 例）、`test/composition/read-only-prompt.test.ts`、`topos-app/test/sandbox-full-access.test.tsx` 需要重写；专家 JSON 的 `mode` 字段与 `expert/parse.ts:172` 的 `CONFINED_SANDBOX_MODES` 白名单**不动**。

## Non-goals

- 不删三档模式，不取消盾牌菜单。
- 不做命令文本的风险分类（C1 是**删**它，不是换个正则）。
- 不做网络管控与资源配额。
- 不追求三平台沙箱能力对齐（`topos-sandbox` D9 不变）。
- 不把「同意」提升到工作区级或用户级——**只在本会话内有效**是本次的边界，跨会话的常驻授权是另一次裁决。

---

## 分批（第一批做完用户就能用起来）

**第 1 批 · 让 Windows 上的用户先能干活**（互相独立，可并行）

1. A1 的不受限直接 spawn 分支（另有 agent 在做，见下）。
2. **C2 + A3**：工具面边界改为跟着模式走。这一条单独做完，用户在「完全访问」档下**立刻**能读写用户主目录——不需要审批、不需要提权、不需要新事件。**这是投入产出比最高的一条**，且它把「档位选了没用」这个最伤人的观感直接消掉。
3. **A7**：环境表改成擦除式。`npm` / `git` / 用户自己的工具链当场可用，`TOPOS_RUNTIMES` 的探测债一并轻掉。
4. **D**：删 `TOPOS_CONTEXT_AUTO_COMPACT` 等三条，澄清 `TOPOS_TEAM`。

第 1 批不碰协议、不加事件、不改审批链路。**做完这四条，用户描述的「写用户路径」就通了。**

**第 2 批 · 起服务**：A5 + A6 + B3（`run_in_background` / `workdir` / 进程组）。协议上只加工具入参与两个新工具，不加会话事件。

**第 3 批 · 提权与同意**：A2 → A4 → B1 → B2 → A8 → A9。**顺序不可换**：A2（逐调用解析）是 A4 与 B1 的前置，没有它，「批准之后变宽」写不出来。

---

## 我放弃的方案与理由

- **删掉三档模式、只留审批**（我上一版的方案）。用户直接否了，而且他是对的：档位是**默认边界**，审批是**例外通道**，只留后者等于每一次越界都要打断人一次——上游把默认边界与例外通道分成两个东西正是为了这个。
- **给审批加「总是允许」**。上游连这一档都没有（`ApprovalPolicy` 只有 `'ask' | 'never'`），理由不难猜：一个记在内存里的「总是允许」既审计不了也撤销不了。B1 之所以能成立，是因为它把「记住」做成了**会话日志上的事实**——列得出、撤得掉、重放得回来。
- **让工具面边界与沙箱边界各留一套，只在 `danger-full-access` 时放开工具面那套**。这是「最小改动」的诱人写法，但它保留了两套判定，而两套判定必然漂移——上游用一个 `writableRoots` 函数消灭这个可能性，理由写在 `roots.ts` 文件头。
- **抄上游那个包**（受限令牌那类）。`topos-windows-runnable` D-W6 已经裁过：抄一份我们体检不了的安全代码，比多一个依赖更贵。本 change 抄的是**做法**，不是代码。

## 与并行改动的关系

另有 agent 正在补「完全访问档下命令一次都执行不了」那个 bug——`tools/bash.ts:377` 无条件走 `assertConfinedPolicy`，缺一条不受限时直接启动原命令行的分支。本轮已实测确认该失败链完整成立（`sandbox-mode-not-confinable` → `never-ran` → 终止整轮）。

**两者不冲突，且那条分支正是本 change 的 A1。** 唯一的对接点是形态：请照上游 `bash-sandbox/src/index.ts:88-94` 的样子——**不受限那条路与受限那条路共用同一份执行体**（env、超时、输出上限、spill 一字不差），差别只有「包不包 argv」与「结果上盖一个 `sandbox: { mode, denied: false }`」。写成两套独立实现的话，两条路的超时与输出上限会各自漂移，而那种漂移没有任何测试会红。`emitRunUnconfined`（`run-driver.ts:246-260`）的逐次留痕保留。

---

## 已知口子

- **明文凭证的读：工具面那条已补，`bash` 那条没有。** C2 + A3 把读改成一律不设防之后，`<home>/config.json` 里的明文密钥对 `Read` 可见了（此前只有 `Bash` 读得到，而 `bashTool: false` 的部署根本没有那条路）。**补法是一份逐条列名的拒绝清单**，不是把读的边界加回来：`scope/runtime-access.ts` 新增 `credentialReason`，与 `runtimeCriticalReason` **共享路径解析（`relativeToHome`）、分开清单**——「改不得」（管写）与「读不得」（管读）不是同一个集合。清单三条，都逐个核过落盘点：`config.json`（`models.secrets` 的明文 apiKey）、`config.damaged.json`（同一份字节的原样存档）、`cli/config.json`（`model.apiKey`，`topos setup` 至今仍写、`resolveSettings` 至今仍读）。判定挂在 `guardReadPath` 上，因此 `Read` / `Grep` 的根 / 视觉插件三条路共用同一份；三档一律拒（**完全访问档也拒**——用户点那一下授权的是读写这台机器，不是把密钥交给模型），且**刻意没有 `.topos` 那条工作区例外**。
  **剩余缺口，一条都不假装它不存在**：① `bash` 那条路 `cat <home>/config.json` 照样读得到，工具面拦不住它——**不要试图在工具面解决**，那正是被 C2 推翻的错误形态（拦 `Read` 只拦得住 `Read`）。真正的解法在存储那一侧：密钥根本不该以明文躺在一份 agent 读得到的 JSON 里，该走系统钥匙串（macOS Keychain / Windows DPAPI / libsecret），或至少挪进一份独立的、`0600` 且**不在任何可读根之内**的凭证文件，由宿主在受限进程之外持有。那是另一件事，规模远超这一刀。② `Grep` 的根落在 `<home>` 时递归扫得到 `config.json` 的正文——路径级的清单挡不住内容级的通道，与 ① 同一类。③ `context.agentHome` 没给（老装配与单测）时这条保护整个不生效；两个组合根都给，`test/composition/tool-context-wiring.test.ts` 钉着。
- **`scope: 'workspace'` + 绝对路径绕得过 `runtime` 那条只读根的结构性排除**。`runtimeReadableRoots` 之所以挡得住明文密钥，靠的是「它从来没被包含进来」（`<ws>/sessions` + 显式开放的可写根，与 `<home>` 根没有包含关系）。边界跟着模式走之后，那份结构性排除**只管得住 `scope: 'runtime'` 那一条路**：同一个文件用 `scope: 'workspace'` + 绝对路径去要，走的是 `guardReadPath`，压根不经过那份根清单。凭证那三条已由上一条补上，但**结构性排除本身不再是一道墙**——今天挡住 `<home>` 下其余东西（`work/`、`memory/`、`library/`）的只剩「没人想到去要」。
- **`TOPOS_HOME` 配到工作区里面时，`.topos` 的运行时保护够不着**。`runtimeCriticalOutside` 只在**工作区之外**生效，而这个限定是必需的：默认布局下工作区本来就住在 `<home>/users/<uid>/workspaces/<wid>/files`，去掉它连 `Write a.txt` 都会撞上 `users` 那一条（`test/composition/runtime-write-wiring.test.ts` 实测过）。代价是 `TOPOS_HOME=<ws>/.topos` 这种布局下，会话日志与捆绑的 Node 落在可写边界之内，那条保护整个失效。**既有行为，本轮未修。** 上一条的凭证保护**刻意不复制这个例外**（凭证文件与默认工作区没有包含关系，不需要例外），因此那种布局下密钥仍然读不到——有一条用例钉着这个差别。
- **自动压缩那一格在设置界面上还不存在**。宿主侧两条路都通了（`desktop.settings` 读、`desktop.remember-auto-compact` 写，各有用例），但 `@topos/app` 里没有那个勾选框——今天要关掉它只能手改 `<数据根>/desktop/config.json`。缺省是**开**，所以这不挡任何人干活；挡的是那句"关得掉"，而它正是把默认打开这件事撑住的两条理由之一（另一条是转录里那条 `topos.context.compacted`，已经在了）。
- **「窗口不知道就整块不装」这条默认已经翻面（后续一刀）。** 上一条那个侦测判据（模型档案里的 `contextWindow`）在**绝大多数机器上根本不成立**——界面上那一格是空的，于是提醒与压缩两条一起从未跑过，用户实测报的「core 里面的 context 没有被接入」就是这个。现在 `contextConfigOf` **总是装**：窗口不知道时取 `ASSUMED_CONTEXT_WINDOW = 131_072`（128K，托管兼容端点的下界；判据是猜低比猜高安全，因为它只驱动提醒），并带 `limitSource: 'assumed'`，**强制 `mode: 'notify'`**（`known && autoCompactEnabled(...)`）。插件那一侧据 `limitSource` 在每条 `context.pressure` 后补一条 `topos.context.limit-assumed`，说清这个数是假定的、真实窗口可能差一个数量级、以及在填准之前历史一个字都不会被压。**不内置「模型名 → 上限」表这条裁决没有变**：危险的从来不是"猜"，是"把猜的当事实用"，而那两个面（不许驱动压缩、必须自报出处）各自有用例钉着。
  **上面三条缺口里的前两条已补，第三条仍在**：

  ① **命令行那一侧"配了也没用"已修好**。`pluginWiringOf` 现在按 `contextWindowOf(env)` 给 `CONTEXT_CONFIG_KEY`：配了 `TOPOS_MODEL_CONTEXT_WINDOW` 就装临近提醒，没配仍然整块不装。**它刻意不跟桌面那侧的假定值**——"本包不猜一个上限"那条裁决没有变，变的只是"配了的时候也当没配"；两个组合根装的东西不必相同，而这里的差别有理由：桌面那侧当初必须假定是因为它对"没配"的降级**看不见**，命令行早就有一种看得见的形态（状态栏与 `/context` 不显示百分比）。**一律 `mode: 'notify'`**，因为本包没有任何一处关得掉自动压缩（桌面那侧有 `autoCompact` 那一格），在没有开关之前替用户选 `auto` 等于让他某天发现对话被悄悄折叠了。用例：`topos-cli/test/commands/context-wiring.test.ts`（三条，跑真的 `topos run`，判据是打印出来的结构化码 `context.pressure`）。

  ② **临近提醒漏算本步输入已修好，且解法是"拆"不是"换顺序"**。`agent/pre-step` 派发在输入落盘之前这个顺序**动不得**（拦截器要能改写、拒绝本次输入，改写后的那一份才是要落盘的），所以新开了一个拦截点 `agent/request`（请求已装配、即将发出、**改不动**），把估算那一半搬过去；改写留在原处。副产品是"估算排在三条注入之后"从此由**结构**保证，不再靠 order 数字排。`pressure.ts` 的缺省历史来源同时从"现读日志再投影"换成**载荷里那一份**——读到的与发出去的之间从此没有缝。用例：`topos-plugin-context/test/pressure-current-step.test.ts`（跑真实运行，只问"这一次报不报得出来"，不关心挂在哪个名字上）。

  ③ **假定值对本地端点偏高**（未修）：Ollama 一类的 `num_ctx` 缺省只有几千 token，那种部署上这条提醒会来得太晚——正解是把窗口填进档案，而那条附注说的正是这句话。

  **新记两条**（都是这一轮才看清的）：④ **命令行上没有自动压缩，也没有打开它的开关**。配了窗口只得到提醒，长任务照旧会撞上限而死；要补的是一个能关得掉的开关，不是把 `auto` 直接塞进去。⑤ **`trim-history` 那次降级此前对宿主完全不可见**——已补，见下一条。

- **`trim-history` 砍掉一半历史重发，此前在会话日志里零痕迹（已补）。** `RETRY_POLICIES['context-overflow']` 是 `adapt-once` + `trim-history`：端点拒了一次，砍掉较早的一半历史重发，**成功就不抛错**。用户侧的现象是「模型怎么突然忘了前面说的话」，而没有任何一处说得出为什么。它直接顶在「**模型可见即已记录**」上——被砍掉的那一半曾经在请求里、现在不在了，重放日志得到的历史因此比模型真正看到的多出一截，而那个差没有任何一处说得出来。补法是**沿用既有词汇表，不新造近义词**：`ModelDegradation` 上原本就有 `streaming` / `cache` 两种降级，`history` 是第三种（`MODEL_DEGRADATION_KINDS`），走同一条 `noteDegradations` 落成 `session.notice`，码是 `DEGRADATION_NOTICE_CODES.history = 'topos.model.history-trimmed'`。**痕迹指得回去**：砍的是消息条数，而每条模型消息都带着自己的出身序号（`ModelMessage.origin.seq`），于是留痕里带**被砍那几条的序号跨度**——被砍掉的内容一个字节都没少，照着那段序号在日志里就能原样翻出来。**不违反"投影不得凭空拼接"**：整句正文在发出那一刻就写进了 `session.notice` 事件的 `message` 字段，投影只是把已经落盘的字节读出来，没有任何一个字是投影时拼上去的。用例：`topos-core/test/loop/history-trim-trace.test.ts`。**剩一个口子**：「从报错正文里学上限」（各家把那个数放在不同位置，且 dashscope 那个数根本不是上下文窗口）仍然没做——它要到这条留痕存在之后才谈得上，本轮不在范围内。
- **`TOPOS_SKILL_INSTALL` 与 `TOPOS_DESKTOP_THEME` 是两把没有界面的锁**。它们不在 `CAPABILITY_BLOCKS` 里，因此不出现在 `capability.list`，`CapabilityPane` 上一行都没有——`work` / `subagent` / `workflow` 那三把锁则连"被环境变量锁住"都画得出来。拨掉它们的后果是模型少一件工具、只会回一句"我做不到"，而界面上没有任何一处说得出为什么。留着它们没错（部署方压制模型面工具是正当接口），缺的是那一行。
- **B1 的同意账本没有跨会话形态**。用户在会话 A 同意了 `~/Projects/x`，会话 B 要重新点一次。这是刻意的（见 Non-goals），但它会被抱怨，且抱怨是合理的。
- **内核沙箱在长驻进程上追不上同意**。B2 成立的前提是「每次调用起一个新进程」；`run_in_background` 起的服务**在它启动的那一刻策略就定死了**，之后同意的路径它拿不到。要么让它重启，要么如实告诉模型「后台进程的边界是启动时那一份」。**目前没有第三条路**。
- **Seatbelt 没有 `--die-with-parent` 的对应物**（B3）。macOS 上「我们死它也死」这条链要另想办法，否则 Ctrl-C 会留下孤儿沙箱进程。
- **`enforcement` 的消费方向与上游不同**。上游只**报告**（`tool-bash/src/index.ts:309-318` 把它放进结构化输出），本仓多一道 `checkEnforcement` 会**拒绝执行**（`tools/guard.ts:462-476`）。今天不出事只因为两个宿主都要 `'partial'`；哪天有人配 `'full'`，Windows 上一条命令都跑不了。本 change 不动它，但记在这里。
- **工具表（名字与描述）不进会话日志**。A4 往工具描述里加的那几百字**又一次**加重了这个缺口（`topos-windows-runnable/tasks.md:259-263` 已记）。
- **`sessionId` 不参与策略这条契约**（A10）没在本 change 里改。今天效果对，是因为那个 runner 自己做了；换后端时它会静默消失。
- **无 CI**。本 change 的验收面（三平台 × 三档 × 提权 × 后台）比既有任何一个 change 都宽，而门禁全在本地钩子上。
- **本轮没有查清的**：DSH 的 `tool-bash-persistent` / `tool-pwsh-persistent`（持久壳）与 `packages/terminal` 是另一套长驻机制，我只读了 `tool-bash` 那条；「起服务」除了 `run_in_background` 之外它是否还有更合适的路子，**没有查**。

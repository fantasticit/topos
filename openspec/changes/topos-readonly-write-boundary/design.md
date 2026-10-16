# 设计：只读运行的写入边界

## 一、实验证据

所有实验在 `fix/readonly-boundary`（基于 `5d9b3e04f`）上做，本机 macOS（Darwin 25.6，
真实 seatbelt 后端）。探针用例是临时文件，跑完逐字节删掉、未提交；骨架见附录 A，实现代理
可以照着复现。

### 1.1 桌面宿主，真实主运行（`@topos/plugin-acceptance` 的 `withHost` + 官方插件运行时）

装配：`@topos/plugin-artifact` + `@topos/plugin-work`，沙箱用宿主缺省（seatbelt），
`homedir` = 数据根 = 临时目录 `H`，工作区 `H/topos/w1`（在主目录里，与真实缺省布局同构）。
每一步一个新会话、一次工具调用，`host.submit(sid, …, 'read-only')`；无人值守那一列多给
`parseUnattendedPreapproval({ approvedMode: 'read-only', allowedViolations: [] })`。
权限请求一律自动拒绝。

| 动作                                           | 交互只读                                     | 无人值守只读                                               |
| ---------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------- |
| `Bash: printf x > H/home-probe.txt`            | **退出码 0，落盘**                           | 拒（seatbelt `Operation not permitted`）                   |
| `Bash: mkdir -p H/.cache/tool && printf x > …` | **退出码 0，落盘**                           | 拒                                                         |
| `Bash: printf x > 工作区/ws-probe.txt`         | **退出码 0，落盘**                           | 拒                                                         |
| `Bash: mkdir -p 工作区/out && printf x > …`    | 退出码 0，落盘                               | 拒                                                         |
| `artifact_publish {name:'probe.md'}`           | 成功，`out/probe.md` 落盘                    | **`path-outside-workspace`：「这次运行没有任何可写位置」** |
| `artifact_draft {name:'draft.md'}`             | 成功                                         | **`path-outside-workspace`**                               |
| `Write write-probe.txt`                        | 发起审批（`tool.side-effect`），拒绝后不落盘 | 无应答通道，拒                                             |

全程**没有一次**审批请求来自 `Bash`。

### 1.2 命令行组合根，真实主运行（`runCli(['run', …])`，`TOPOS_SANDBOX_MODE=read-only`）

命令行用例夹具把环境里的 `HOME` 指到临时目录，但 `ProcessContext.homedir` 取的是进程真实
主目录（`/Users/custw`），工作区落在临时目录里——**正好是「工作区不在主目录里」那一格**：

| 动作                                                            | 结果                                                               |
| --------------------------------------------------------------- | ------------------------------------------------------------------ |
| `Bash: printf x > 工作区/ws-probe.txt`                          | 拒                                                                 |
| `Bash: printf x > /Users/custw/.topos-readonly-probe-<pid>.txt` | **退出码 0，真实主目录里落了文件**（已手动删除）                   |
| `artifact_publish`                                              | **`path-outside-workspace`：「写得进去的是这几个：/Users/custw」** |

这一条同时证明了两件事：只读运行的 shell 能写真实主目录；`artifact_publish` 在 macOS
交互只读下能用，只是包含关系碰巧成立。

另：命令行非交互 `run`（`unattended: !interactive`）只影响审批应答，**不收窄可写集合**——
`--non-interactive` 的只读运行与交互一样能写主目录。（见 §六 裁决点 4。）

### 1.3 Windows（代码路径 + 注入）

无法在本机跑 Windows ACL 后端。证明分两段：

- 代码路径：`topos-host/src/run-driver.ts` 的 `runtimeAccessOf` 与 `topos-cli/src/commands/
runtime-run-body.ts` 都传 `extraWritableRoots: defaultWritableRootsFor({ platform:
process.platform, … })`；`core/src/node/writable-roots.ts:42` 在 `win32` 上返回 `[]`。
  主运行没有别的可写根来源（产物落点只经 `derivedWritableRoots` 进派生运行，
  `run-wiring.ts:256` 且只在有派生运行 owner 时才算）。
- 注入：在 `@topos/plugin-artifact` 里用 `resolveSandboxPolicy({ approvedMode: 'read-only',
extraWritableRoots: <win32 那一份 = []> })` 造出与 Windows 主运行逐字段相同的策略，交给
  真的 `createArtifactPublishTool`：回 `{ ok: false, code: 'path-outside-workspace' }`，
  「这次运行没有任何可写位置」。与 1.1 无人值守那一列同形。
- 旁证：`openspec/changes/topos-approval-security-center/tasks.md:41` 记过 Windows 真机上
  两条自动化用例因「期望主目录进可写集合、而 Windows 返回空」失败——同一份事实。

### 1.4 结论

| 问题                                     | 结论                                                                                                                                                                          |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. 只读主运行拿不到产物目录              | **证实**。Windows 交互只读、全平台无人值守只读、以及工作区不在主目录里的 macOS / Linux 交互只读，`artifact_publish` / `artifact_draft` 全部失败。                             |
| 2. 交互只读运行 shell 能写主目录与工作区 | **证实**（桌面宿主与命令行两个组合根，seatbelt）。bwrap / Landlock 由同一个 `writableRootsFor` 产 argv，按代码推断同样成立，待 Linux 真机。Windows 上额外根为空，此条不成立。 |

## 二、根因

- **问题 1**：主运行的额外可写根只有平台缺省一项，产物落点只为派生运行物化；macOS / Linux
  上 `artifact_publish` 能用全靠「工作区 ⊂ 主目录」这个巧合。
- **问题 2**：`writableRootsFor` 把**与模式无关**的 `extraWritableRoots` 并进只读档，而两个
  组合根把为 `workspace-write` 依赖缓存开的「整个主目录」当成这份模式无关的清单传了进去。

两句话的共同主语是「额外可写根不分档」。`topos-sandbox` D2 允许只读档带额外根，本意是
「受限子代理的状态目录」这种**逐条列名的窄口子**；整个主目录不是窄口子，它把只读档的
空基础集合整个抵消了。

### 2.1 当初为什么这么定（既有裁决）

- `f5045552d`（2026-08-21）「缺省可写根放开到用户主目录」：理由是 `npm install` / pip /
  cargo 在 `workspace-write` 下写不了 `~/.npm` 等缓存，整轮卡死。提交说明与
  `writable-roots.ts` 文件头都只论证了**可写档**；只读档被带进去不是一条裁决，是副作用。
- `1789381ef` 第 4 条已经记过这笔账：「可写根不分模式——只读成员的 `Bash` 同样够得着主目录」，
  随后派生运行改成了 `DerivedWritableRootsByMode`（只读 = 落点，可写 = 落点 + 主目录）。
  **主运行没有跟上**——这正是本 change 要补的。
- `topos-automation` tasks 3.1：无人值守收窄成「工作区 + 临时区，不含 `$HOME`」，并在
  `1789381ef` 第 1 条修正为「工作区内的额外根保留」。这条在只读档下已经是对的，只是主运行
  从来没有工作区内的额外根可保留。

## 三、修法

### 3.1 只读档的可写集合

> **只读 = 运行时声明的私有落点，此外什么都没有。** 不含主目录、不含工作区、不含临时区；
> 写入汇（`/dev/null`）照旧由后端内置。

「运行时声明的私有落点」今天只有一类：启用插件经 `platformNeeds.delegatedWritableRootDirnames`
声明的工作区内目录（产物插件的 `out/`、`drafts/`），由 `ensureDerivedWritableRootsByMode`
建好、realpath、做工作区包含校验。

其余几类运行时写入**不需要进沙箱可写根**，核实如下：主题（`plugin-app-theme`）、技能安装
（`plugin-skill`）、知识库（`plugin-wiki`）、生图（`plugin-image-generation`）四处写入工具都先过
`guardWriteMode`，只读下一律拒，与沙箱可写根无关；`runtimeWritableRoots` 按 `composition/
tools.ts` 的既有裁决刻意不进沙箱。产物两件工具是**唯一**在只读下靠可写根放行的写入工具。

工作区可写档不变：工作区 + 临时区 + 落点 + 平台缺省（主目录；Windows 为空）。

### 3.2 选档的位置：core 在解析出最终模式之后选

- `ResolveSandboxPolicyInput` / `ToolSuiteConfig` / `AgentConfig` 新增
  `extraWritableRootsByMode?: { readOnly; workspaceWrite; workspaceRootIdentity? }`
  （与 `DerivedWritableRootsByMode` 同形，直接复用该类型）。
- `resolveSandboxPolicy` 在 `pickMode` 之后按**解析出的** `mode` 选：`read-only` → `readOnly`，
  `workspace-write` → `workspaceWrite`，`danger-full-access` 不进沙箱、无所谓。
  `readOnly` 同时作为 `workspaceConstrainedWritableRoots`（与派生运行今天的写法一致），
  受既有的 realpath 重验保护。
- 同时给 `extraWritableRoots` 与 `extraWritableRootsByMode` 视为配置错误，构造期抛——两份
  来源必然漂移。
- **为什么不在组合根选**：模式的最终来源有四档（批准 > 预批准 > 会话记录 > 部署缺省），
  只有 `resolveSandboxPolicy` 看得全；命令行今天走的是 `deploymentMode`，桌面走的是
  `approvedMode`，在组合根各选一次就是两份判定。
- 无人值守收窄（`narrowPolicyForUnattended`）**不动**：它在选档之后跑，只读档下落点全在工作区
  内、原样保留；可写档下照旧摘掉主目录。于是「无人值守与交互同一条规则」在只读档是字面成立，
  在可写档差一个主目录（既有裁决）。

### 3.3 两个组合根怎么一致地具体化

- **桌面宿主**：`run-wiring.ts` 的 `wiringFactsOf` 把「算不算落点」的条件从
  `platformNeeds.required` 改成 `required || (landingDirnames.length > 0 && 本轮可能是只读)`；
  `runtimeAccessOf` 不再传 `extraWritableRoots: defaultWritableRootsFor(…)`，改传
  `extraWritableRootsByMode`：有落点时就是那份 `DerivedWritableRootsByMode`，没有时是
  `{ readOnly: [], workspaceWrite: defaultWritableRootsFor(…) }`。
- **命令行**：`runtime-capabilities.ts` 的 `derivedWritableRootsOf` 与 `runtime-run-body.ts`
  的 `extraWritableRoots` 同步改，形状与宿主逐字段相同。
- 把「没有落点时的那份 ByMode」做成 `@topos/core/deploy` 的一个函数（如
  `writableRootsByModeFor(input, landing?)`），两边只读结论——与 `defaultWritableRootsFor`
  当初放在 deploy 的理由相同。
- `ensureDerivedWritableRootsByMode` 的名字里「Derived」不再准确，改名为
  `ensureWritableRootsByMode`，旧名保留一版转发（插件包不直接用它，只有两个组合根，可以
  直接改；是否保留转发见实现时 `grep`）。
- `platformNeeds.delegatedWritableRootDirnames` 的语义扩成「本插件的写入工具在**任何**运行里
  落盘的工作区内目录」；字段名是否改见 §六 裁决点 2。

### 3.4 「本轮可能是只读」怎么判，以及落点目录何时创建

落点要不要先建出来，要分两条路看（已核对代码）：

- **命令那条路**：`tools/bash.ts:495` 每次调用前跑 `revalidateWorkspaceConstrainedWritableRoots`，
  它对 realpath 失败（不存在）的受约束根直接丢掉。所以不预建不会让 bwrap 撞上不存在的
  `--bind` 源而 `die()`，代价只是本轮 shell 写不进那个还不存在的落点。
- **文件工具那条路**：`guardWritePath` 不重验，按每次写入的解析结果做包含判定；产物两件工具
  自己 `mkdir`（实测全新工作区里 `artifact_draft` 直接建出 `drafts/`）。不预建也能用。
- **但受约束根要被 `resolveSandboxPolicy` 接受，必须带 `workspaceRootIdentity`**，而这份身份
  今天只由 `ensureDerivedWritableRootsByMode` 在建目录时顺手产出。

因此有三种做法：

| 做法                                                       | 代价                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. 声明即建（每轮都调 `ensureWritableRootsByMode`）        | 产物插件缺省开启，几乎每个工作区多出空的 `out/`、`drafts/`；翻掉 `artifact-derived-roots-wire.test.ts`「只有 landing owner 时不创建」两份用例                                                                                                              |
| B. **只在本轮模式为只读、或有派生运行 owner 时建**（推荐） | 组合根要知道本轮模式：桌面交互走 `submit.sandboxMode`、无人值守走 `preapproval.approvedMode`，命令行走 `options.sandboxMode`。判据只决定「建不建」，不决定「选哪档」；万一与 core 解析出的模式不一致，结果是只读档拿到空表、产物工具 fail-closed，不会放宽 |
| C. 不建，只算工作区身份并按词法形式发布落点                | 最少副作用；但要新写一个「只取身份、不建目录」的函数，且要实测确认 `resolveSandboxPolicy` 对不存在的受约束根、`guardWritePath` 对不存在的根都按预期放行 / 拒绝。可作为 B 之后的收敛                                                                        |

可写档里工作区本身可写，产物工具自己 `mkdir`，不需要预建——B 与今天的行为一致。

## 四、对既有用户行为的影响

收紧只发生在 **macOS / Linux 的交互只读主运行**（桌面「只读」档、命令行
`TOPOS_SANDBOX_MODE=read-only`）。Windows 与无人值守只读今天已经是空集合，只会多出产物落点，
是放宽。

今天在交互只读下「能用」、修完之后会失败的事：

| 类别                 | 例子                                                                                                                                                                                                                 | 修后表现                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| shell 往工作区写     | `> out.txt`、`sed -i`、`git commit` / `git fetch`（写 `.git`）、`npm install`（写 `node_modules`）、构建产物                                                                                                         | 拒。这正是「只读」该有的样子，`41-mode.md` 已经这么说。                                        |
| shell 往主目录写缓存 | `npm` / `npx`（`~/.npm/_cacache`、`_logs`）、`pip` / `uv`（`~/.cache`）、`cargo`（`~/.cargo/registry`）、`go build` / `go test`（`~/Library/Caches/go-build`）、`gradle`（`~/.gradle`）、`gh`（`~/.config/gh` 状态） | 拒。依赖这些的「只读检查」（如 `go test`、`npx tsc --noEmit` 首次拉包、`cargo check`）会失败。 |
| 语言运行时的副产物   | Python `__pycache__`、`.pytest_cache`、`node --cpu-prof` 输出                                                                                                                                                        | 写入失败；Python 与 pytest 对此容错（仅告警），其余视工具而定。                                |
| shell 写主目录别处   | 往 `~/Documents`、别的项目写                                                                                                                                                                                         | 拒。这是本 change 要堵的洞本身。                                                               |

**已经在只读下失败、不受本 change 影响的**：系统临时区（`/tmp`、`$TMPDIR`）——三个后端在
只读档下从来不放行临时区（`writableRootsFor` 的 `byMode` 为空表），所以需要临时区的工具
今天在只读下已经跑不了。

**处理方式（推荐）**：不为只读档开缓存口子。只读的定义就是「什么都不写」，需要装依赖、
跑构建、跑会落缓存的测试，是可写档的事；拒绝回执（`readOnlyDenialMessage`）已经告诉模型
「请让用户把本次运行改为可写模式」，`41-mode.md` 同义。若实测有大量「只读调研也要跑一下
`go test`」的诉求，正确的方向是给只读档一个**本次运行私有、随运行回收**的暂存目录并把
`TMPDIR` / `XDG_CACHE_HOME` / `npm_config_cache` / `GOCACHE` 指过去——那是一次独立的改动，
不在这里顺手做（见 §六 裁决点 1）。

**提示词**：修完之后 `41-mode.md`（「shell……同样写不进去」）、`62-artifacts.md`（「不受只读
运行的写入限制」）、`58-automation.md`（「缺省只读模式下可写入的只有产物」）三句都变成真话，
**不需要改文本**。唯一需要核对的是 `41-mode.md` 的「写入类工具会被拒」：交互只读下 `Write`
实际是发起审批、批准后单次放行（§七 第 1 条），不属于本 change。

## 五、守卫设计

### 5.1 每个沙箱后端：只读主运行的可写集合

core 层，**从主运行的配置形状出发**（`extraWritableRootsByMode` + 只读模式 →
`createToolSuite` / `resolveSandboxPolicy` → 后端 `confine` argv）：

| 后端        | 本机可跑的层（替身 argv）                              | 真内核层                                                                      |
| ----------- | ------------------------------------------------------ | ----------------------------------------------------------------------------- |
| seatbelt    | 策略正文里没有工作区、主目录的 `(subpath …)`，有落点的 | 本机：`printf > 工作区/x`、`> 主目录/x` 退出非零且盘上无文件；`> 落点/x` 成功 |
| bwrap       | argv 里没有工作区、主目录的 `--bind`，有落点的         | **需 Linux 真机**（`bwrap-kernel.test.ts` 同一套跳过条件）                    |
| Landlock    | argv 里没有工作区、主目录的 `--rw`，有落点的           | **需 Linux 真机**，且 ABI < 3 时 `truncate` 挡不住（既有已知 `partial`）      |
| Windows ACL | argv 里没有工作区的 `--writable`、只有落点             | **需 Windows 真机**（`windows-sandbox-live.test.ts` 同一套）                  |

「主目录」那一格在替身层要用一个**包含工作区**的主目录，否则「主目录不在可写集合里」与
「工作区不在可写集合里」两条断言可以被一个只摘工作区的实现同时满足。

### 5.2 真实主运行：`artifact_publish` 在只读下成功，shell 写不进去

放在 `@topos/plugin-acceptance`（唯一同时装得起宿主 / 命令行与官方插件的地方），三条：

1. 桌面宿主，交互只读：`artifact_publish` 与 `artifact_draft` 成功且落盘；同一轮
   `Bash` 写工作区与写主目录都 `isError` 且盘上无文件。
2. 桌面宿主，无人值守只读（`preapproval`）：同上。
3. 命令行，`TOPOS_SANDBOX_MODE=read-only`：同上。

**工作区必须放在主目录之外**（桌面宿主的 `withHost` 目前把工作区建在 `homedir/topos/` 下，
需要 `createWorkspace` 显式给一个主目录外的根，或把 `homedir` 指到别处）。否则把主目录
放回只读档的变异会让 `artifact_publish` 那条照样绿——只剩 `Bash` 那条断言在守。

既有的「只读运行下交付成功」用例都守的是派生运行（`artifact-derived-roots-wire.test.ts`
两份、`prebuilt-team-charter.test.ts:311`、`member-writable-roots.test.ts:98`、
`unattended-policy.test.ts:137`）。它们保留；新加的三条守主运行。

### 5.3 计划中的变异检验

| 改坏哪里                                                                                 | 应当变红                                                  |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `resolveSandboxPolicy` 选档时只读也取 `workspaceWrite`                                   | 5.1 全部后端的「主目录 / 工作区不在」；5.2 的 `Bash` 断言 |
| 组合根主运行不再交落点（`readOnly: []`）                                                 | 5.2 的 `artifact_publish` 三条                            |
| 只在桌面宿主改、命令行不改                                                               | 5.2 第 3 条                                               |
| `narrowPolicyForUnattended` 改成全收（不保留工作区内）                                   | 5.2 第 2 条                                               |
| 主运行只读档不再带 `workspaceRootIdentity`（受约束根被 `resolveSandboxPolicy` 整个丢掉） | 5.2 的 `artifact_publish` 三条                            |

## 六、需要裁决的点

1. **只读档要不要一个运行私有的暂存 / 缓存目录？** 推荐「不要，先收紧」：只读本来就不给
   临时区，修完后行为在三个平台上一致；暂存目录作为独立 change。
2. **`delegatedWritableRootDirnames` 要不要改名？** 它现在的意思变成「任何运行里的落点」。
   推荐保留字段名、改注释与平台语义（`@topos/plugin-node-api` 是插件对外契约，改名要过一版
   兼容），在 `topos-plugin-*` 的契约 change 里记一笔。
3. **落点何时建**：推荐 §3.4 的 B「本轮只读或有派生运行 owner 时建」。A「声明即建」更简单，
   代价是缺省开启的产物插件会在每个工作区留下空 `out/`、`drafts/`，并翻掉既有用例；C「不建」
   副作用最小但需要先实测。
4. **命令行非交互 `run` 要不要按无人值守收窄？** 今天它只影响审批应答，可写档下仍带主目录。
   它是用户在终端里亲手起的，与定时任务的「提示注入 → `rm -rf ~/Documents` → 无人可问」
   攻击链不完全同形，但「无人可问」那一环是一样的。本 change 不动它（只读档修完后两者在
   只读下已经一致），建议另起一条评估。
5. **只读档下 shell 写落点要不要放行**（还是只放行产物工具）？推荐放行：派生运行今天就是
   这么做的（`artifact-derived-roots-wire` 守着「只读子代理 `Bash` 写 `out/report.md` 成功」），
   `guard.ts` 也明确要求命令那条路与文件工具那条路认同一份可写根。代价是只读运行的 shell
   能覆写 `out/` 里上一轮的交付文件——资料库是内容寻址的快照，已交付的那一份不受影响。

### 6.1 裁决（实现前定下）

1. **只读档的可写集合 = 运行时声明的私有落点**（今天即产物插件的 `out/`、`drafts/`），不含
   主目录、工作区、临时区。本轮**不加**只读私有暂存 / 缓存目录，另立项。
2. **选档放 core**：`extraWritableRootsByMode` 进 `ResolveSandboxPolicyInput` /
   `ToolSuiteConfig`（`AgentConfig` 继承之），`resolveSandboxPolicy` 在 `pickMode` 之后取档；
   与 `extraWritableRoots` / `workspaceConstrainedWritableRoots` /
   `workspaceConstrainedRootIdentity` 任一同时给即构造期抛 `INVALID_WRITABLE_ROOT`。两个组合根
   都改交 ByMode；deploy 加 `writableRootsByModeFor`，另加两边共用的
   `ensureRunWritableRoots`（一次物化主运行与派生运行两份）。
3. **`delegatedWritableRootDirnames` 保留字段名**，语义扩为「运行时在任何运行里的私有落点」，
   只改注释与说明（插件对外契约，改名要过一版兼容）。
4. **落点创建时机选 B**：本轮只读（交互取提交模式、无人值守取预先批准模式）或有派生运行
   owner 时才建。判据只决定建不建，不决定选哪档；两者不一致时只读档拿空表、fail-closed。
5. **只读档下 shell 写落点放行**，与派生运行现状、`guard.ts` 同一份可写根一致。
6. **命令行非交互 `run` 本轮不按无人值守收窄**，记入 tasks 后续。
7. 顺带修两处文字：只读档 `path-outside-workspace` 回执的下一步改为「请让用户把本次运行改为
   可写模式」（`WRITE_REMEDY_BY_MODE`）；`41-mode.md` 按代码事实把「写入类工具会被拒」改为
   「每次调用都要用户当场批准，未获批准或无人可批准时不执行」，行为不变。

### 6.2 实现中与设计不同之处

- `ensureDerivedWritableRootsByMode` 直接改名 `ensureWritableRootsByMode`、类型改名
  `WritableRootsByMode`（定义挪到 `exec/policy.ts`，deploy 转出），**不保留旧名转发**：全仓只有
  两个组合根与 core 自己的用例在用。
- 桌面宿主的 `derived-writable-roots.ts` 删除，`run-wiring.ts` 直接调 `ensureRunWritableRoots`。
- 命令行进程内连接器（`connect.ts`）此前只把注入的主目录交给引导文件、不交给进程上下文，
  于是可写根按真实 `~` 算。改为一并交给 `openProcess`——否则命令行验收只能往开发者真实主目录
  里写探针文件。
- Landlock 后端对内含禁区（`homeEscapePaths`）的根整个不授权，主目录在那个后端上从来不进授权表；
  因此「只读档误取可写档」这一变异在 Landlock 替身层杀不死（见 tasks 4.5），由另外三个后端与
  主运行验收守着。

## 七、额外发现（第 1、2 条的文字部分已按裁决 7 在本 change 顺带修，行为未改）

1. 交互只读下 `Write` 不是「被拒」，而是发起一次 `tool.side-effect` 审批；用户批准后
   `guardWriteMode` 认 `callApproval` 放行（`guard.ts` 的既有设计，`boundary-follows-mode.test.ts`
   「只读档也只对冻结的已批准写入调用临时开放目标目录」守着）。`41-mode.md` 的「写入类工具
   会被拒」与此不完全一致。
2. 只读档 `path-outside-workspace` 回执的结尾是「要写别处，请让用户把沙箱模式改为完全访问」，
   无人值守下没有用户、只读下合理的建议是「可写模式」而不是「完全访问」。属
   `topos-prompt-hygiene-and-web-access` 的拒绝回执那一组。
3. `sandbox.ts` 里 `narrowPolicyForUnattended` 的注释称「整个 `$HOME` 进可写集合」只是
   `workspace-write` 的事；修完之后这句话才成立，注释可以顺手收短。

## 附录 A：主运行探针骨架

```ts
// packages/topos-plugin-acceptance/test/host/<probe>.test.ts
const plugins = await startOfficialPluginRuntimeFixture(
  new Set(['@topos/plugin-artifact', '@topos/plugin-work']),
);
await withHost(
  async (host, home) => {
    await provisionModel(host);
    await openWorkspace(host);
    const ws = (await host.workspaceOf('w1')).scope.root;
    // 每一步：createSession → attach（把 kind:'request' 的帧自动答 {type:'permission',decision:'rejected'}）
    //        → host.submit(sid, '探针', 'read-only', undefined, preapproval?) → 等 status idle
    // 传输：首个请求吐一个 tool_call（Bash / artifact_publish / Write），见到 tool_result 就 end_turn
  },
  { transport, pluginCatalog: plugins.host.catalog, pluginContributions: plugins.host.registry },
);
// 判据：tool_result.isError + 盘上 existsSync
```

命令行版用 `runCli(['run', …], SILENT, { env: home.env({ TOPOS_SANDBOX_MODE: 'read-only' }),
connect: createInProcessConnector({ modelTransport: fakeModel([callsToolTurn(…), …]),
pluginContributions }) })`，夹具 `createOfficialPluginRuntimeFixture(['artifact', 'work'])`。

# Windows 开箱即用：设计裁决

权威背景只读：`openspec/changes/topos-sandbox/design.md`（D1–D11、D13）。本文件**不重开**那些裁决，只补「TypeScript 接缝已落地、原生启动器与宿主装配未接上」这一段，外加「开箱即用」这条新增的验收标准所强迫的两个决定。

不重开的裁决，碰到时去原文读理由：**D1** 不对 shell 文本做风险分类；**D2** `danger-full-access` 的绕过是调用方显式分支；**D3 / D9** Windows 后端恒报 `partial`；**D5** 查找与 Bash 是两条接缝，查找的退出码 1 不是沙箱故障；**D6** 良性提示按整行精确相等剔除，文案单一来源；**D7** 无可用后端即 fail-closed；**D8** 多候选时功能探针说了算；**D10** 凭证不进 agent 环境，运行器不合并 `process.env`；**组合根是唯一把接缝具体化的地方**；**`@topos/core` 原则上不读环境变量**——已有例外是 `resolveWindowsConfineLauncher` 这种「部署方给出的信任根路径」，本 change 新增的 `TOPOS_SHELL` 同样由 CLI / host 读入后注入，core 只提供纯函数、`env` 表由调用方传入。

---

## D-W1：Windows 上的壳是**捆绑的 busybox-w32**，不是探测到的 Git Bash

### 决定

安装包与 win32 npm 平台包各带一份 `busybox.exe`。Bash 工具在 Windows 上的 argv 前缀是 `[<busybox.exe>, 'sh', '-c']`。

解析顺序只有两级：`TOPOS_SHELL`（部署方 / 用户显式指定的绝对路径）→ 捆绑的 busybox。**不探测** `C:\Program Files\Git\bin\bash.exe` 一类的已装软件。

### 为什么不是「探测已装的 Git Bash」

因为那不满足开箱即用。干净 Windows 上候选全不命中，第一次 Bash 调用得到 `launch-failed`，而 `loop/failure.ts:48` 把它映射成 `never-ran` = 终止运行。现象与今天的「沙箱不可用杀轮」不可区分，只是错误文案换了一句。

即使把探测作为 busybox 之外的**优先**候选也不行：有 Git 的机器跑真 bash、没有的跑 ash，同一份命令两种语义，bug 报告无法复现。**可预测性优先于单机最优**——这与本仓库「信任根不猜、路径不搜 PATH」的一贯态度是同一条。用户想要真 bash，`TOPOS_SHELL` 就是那条显式分支。

### 为什么是 busybox-w32，不是 MSYS2 的 bash

MSYS2 / Git Bash 的 `bash.exe` 是真 bash 5（有 `[[ ]]`、数组、进程替换），但它带一层 **POSIX 路径模拟**：`pwd` 给出 `/c/Users/...`，调用原生程序时对参数做启发式转换。而本项目的工作区根是 Win32 路径、沙箱授权的也是 Win32 路径、`guardWorkspacePath` 判定的还是 Win32 路径。模型在壳里 `cd` 之后拼出来的路径会以 `/c/...` 形态流回工具边界——这正是上游方案拒绝 WSL 时说的「进 WSL 会错根」，只是程度轻一些。`MSYS2_ARG_CONV_EXCL` 之类的开关是在跟一层启发式打补丁，跟不完。

busybox-w32 是**原生 Win32 程序**，没有这一层：路径就是 `C:\...`。单文件、无 DLL 依赖、约 1MB，自带 `ash` 与约 200 个 applet（`ls` `cat` `grep` `sed` `awk` `find` `xargs` `wc` `tar` `head` `tail` …），且 applet 由 `sh` 内部直接解析，不依赖 PATH。

### 代价，说清楚不粉饰

`ash` 不是 bash。**没有** `[[ ]]`、数组、`<<<`（here-string）、`<()`（进程替换）、`local -n`。模型写出这些会得到语法错误。缓解只有一条：Windows 上的系统提示里明说壳是 POSIX sh。**不做命令文本翻译层**——那是 D1 禁止的「理解意图」的近亲，且永远跟不上。

许可证：busybox 是 GPLv2。作为独立聚合物随安装包分发是合规的，但必须随附许可证全文与源码书面要约（Git for Windows 自己就是这么发的）。这不是可以「回头再补」的事项，进不了发布检查单就是违约。

### 不选的其它路

- **`cmd.exe` / PowerShell 当 Bash 工具的壳**：模型产出的是 bash 语法，换成 cmd 是换一种不可用，且工具名变成谎言。
- **WSL**：工作区与授权都是 Win32 路径，进 WSL 会错根；且 WSL 本身要用户安装。
- **不捆绑、只写文档**：即上游方案。见上。

---

## D-W2：工作区 ACE 由启动器**加与撤**，不留残留

### 问题

已冻结的 argv 里有 `--grant-write <root>`。在 Windows 上「授予写权限」的落点是往那个目录的 DACL 里**写一条 ACE**——这是对用户磁盘的持久修改。上游方案对这条 ACE 的生命周期只字未提，那样写出来的启动器就是个往用户目录里撒 ACE 的东西：谁回收、什么时候回收、崩溃残留归谁、工作区被删或迁移后那条 ACE 跟着谁走，全都没有答案。

### 决定

启动器在 spawn 载荷**之前**加 ACE，在载荷退出**之后**撤 ACE。撤销失败与加不上一样，都按启动器自身失败处理（`topos-confine: ` 前缀 + 退出码 125）。

崩溃残留由**下一次启动**清理：加 ACE 时同时在受授权对象上留一个可识别的标记（授权用的 SID 本身就是标记——它是本次运行独有的、进程退出后不再有任何令牌持有它），下次启动扫到属于 Topos 且无活跃持有者的 ACE 一律清掉。

### 对已冻结契约的影响

`confine(argv, policy)` 目前是纯函数、返回 argv 就完了，没有「解除授权」的接缝——**这一点不变**。撤销发生在启动器进程内部，TypeScript 侧看不见，因此 argv 形状、良性行、125 闸门、`partial` 报告**一字不改**。这是选择「启动器自己负责」而不是「core 加一个 `release()` 接缝」的主要理由：后者会把一个跨进程的生命周期问题渗进已冻结的接口，且在 core 侧永远拿不到「进程真的死透了」这个事实。

### 不选的路

- **授权持久保留**（Chromium 给自己目录加 ACE 就不撤）：实现最省事，但工作区目录的 DACL 被永久改动，用户删库、迁移、换机之后无人回收。对一个「跑在用户自己项目目录里」的 agent 运行时，这是把副作用留在用户资产上。

---

## D-W3：查找走 `WorkspaceFs`，不 spawn 任何 Unix 二进制

Windows 默认不再构造 `/usr/bin/find` / `/usr/bin/grep`。

**不**在 `src/tools/` 里 import `node:fs`（目录纪律：碰盘只经端口），也**不**新写 walker：`WorkspaceFs.listFiles` 已经递归普通文件、不跟随符号链接、按路径排序。引擎只消费 `listFiles` + `readBytes`。

匹配语义必须与现 POSIX 缺省同形：

- **Glob**：现缺省是 `find -path "${root}${sep}${pattern}"`。`-path` 的 `*` **跨越路径分隔符**（它不带 `FNM_PATHNAME`），所以 `*.ts` 的含义是「任意深度下以 `.ts` 结尾」，不是「仅当前目录」。引擎必须复制这个含义，**禁止**用只匹配 basename 的常见 glob 实现。
- **Grep**：递归、逐行，输出 `相对路径:行号:内容`；含 NUL 的文件视为二进制跳过（对应 `grep -I`）。正则按 JavaScript `RegExp`。
- **无匹配**仍 `ok: true`；越界路径仍走 `guardWorkspacePath` 拒绝为 `path-outside-workspace`。
- 超时按现工具同量级（30s），超时报 `search-failed`，**不得**假称无匹配。

已知不一致：JS `RegExp` 与 POSIX grep 的 BRE/ERE 不同，同一个 pattern 在 Windows 与 macOS 上语义可能不同。本阶段接受并**写进 README**，不靠沉默。要彻底消灭这个分叉，得把 Unix 也切到引擎——那是独立回归，不是让 Windows 能用的前置。

不选的路：`find.exe`（Windows 的 find 是找字符串，不是 POSIX find）；PowerShell `Get-ChildItem`（多一层转义、语义对不齐、又把查找绑回退出码）；捆绑 `rg.exe`（体积与信任根，宿主将来仍可通过 `searchCommands` 接入）；用 Git 自带的 find/grep（把查找可用性绑死在 Git 安装上）。

---

## D-W4：环境白名单要「最小可用」，不是「最小」

`topos-sandbox` D10 与运行器契约不变：传入的 `env` 就是完整表，不合并 `process.env`。但空表在 Windows 上等于所有 Win32 程序都找不到系统目录。

由 CLI 与 `@topos/host` 在装配时构造（`buildAgentProcessEnv`，纯函数、宿主喂表），**不**在 `createBashTool` 内部猜测。

Windows 表的构成：

- `SystemRoot` / `WINDIR`：来自宿主对应键，缺则 `C:\Windows`
- `SystemDrive`：来自宿主或从 `SystemRoot` 推出
- `TEMP` / `TMP`：`os.tmpdir()` 的 realpath（沙箱策略已把系统临时区列为可写例外；Seatbelt 注释里的 realpath 纪律这里同样适用）
- `PATH`：`${SystemRoot}\System32`、捆绑 busybox 所在目录、`path.dirname(process.execPath)`（当前 Node），外加**从宿主 PATH 中探测到确实存在 `git.exe` / `node.exe` 的那些目录**
- `USERPROFILE` / `APPDATA` / `LOCALAPPDATA` / `HOMEDRIVE` / `HOMEPATH`：**复制**
- 键名匹配 `/key|token|secret|password|credential/i` 的条目：**一律不复制**，即使出现在上面的来源里
- `TOPOS_MODEL_API_KEY`：不复制

语言环境仍由 Windows 后端的 `--setenv LC_ALL=C` / `LC_MESSAGES=C` 注入，不在这张表里重复扮演沙箱。

### 为什么复制 `USERPROFILE` 这一类，而不是像上游方案那样全砍

上游方案以「凭证邻域」为由砍掉它们。这不换来任何安全收益：**本后端根本不限制读**（`windows-acl.ts` 文件头白纸黑字：「读取不受限、出站网络不受限」），受限进程照样能 `type C:\Users\<me>\.aws\credentials`——把 `USERPROFILE` 从环境表里拿掉，只是让它多写一行代码去猜同一个路径。

代价却是真的：没有 `USERPROFILE`，git 读不到全局配置；没有 `APPDATA`，npm 找不到 prefix。开箱即用的目标下这是净负。

D10 管的是**凭证**（API key、token），不是用户目录路径。按键名正则剔除凭证是对 D10 的正确落实；砍掉路径键不是。

### PATH 里的 git/node 目录为什么是探测而不是继承

整表继承宿主 PATH 会把宿主的一切带进来（含被人塞进 PATH 的东西），且违背「不合并 `process.env`」。探测式只挑出**真的存在那个可执行文件**的目录，性质仍是白名单。

---

## D-W5：沙箱不可用时在**会话开始前**降级，不在第一次调用时杀轮

今天的兜底全部发生在「模型第一次调 Bash」那一刻，而那一刻的代价是 `never-ran` = 终止整轮。

桌面是部署方，应当在 sidecar 起来时就跑一次沙箱事实探测。不可用时：在 UI 上说清楚，**并且工具表里干脆不装 Bash**。模型于是会用 Read / Glob / Grep 继续干活，而不是撞死。

这**不违反 D7 的 fail-closed**：fail-closed 禁止的是「沙箱不可用却照样不受限地执行」。不提供该能力与之相反——它连执行的机会都不给。悄悄放行仍然非法，`danger-full-access` 仍然只能由用户显式选择，且桌面 UI 仍不提供该选项（`topos-desktop-client` 裁决），CLI 才是那条显式分支。

---

## 关于 1314 的风险评估修正

上游方案把 `ERROR_PRIVILEGE_NOT_HELD`(1314) 列为头号风险。这估高了：Chromium 的 broker 就是在**非提权、中完整性**进程里 `CreateRestrictedToken` + `CreateProcessAsUser` 创建渲染进程的；`CreateProcessAsUser` 的文档原话是 `SE_ASSIGNPRIMARYTOKEN_NAME`「may be required **if the token is not assignable**」，而从调用方自己的主令牌派生出的受限令牌是可指派的。

Spike 仍然要做（真机器上没跑过的东西不算数），但预期会过。真正会咬人的是另外两条：

1. **载荷进程读不到自己的 exe 与系统 DLL**——受限 SID 列表里必须保留 Everyone / Logon SID，否则进程起不来。这正是 `partial` 的来源，不是可以顺手收紧的地方。
2. **ACE 的生命周期**——见 D-W2。

回退方案（若 1 走不通）：`TokenIntegrityLevel = Low` + Job Object + 工作区 ACL，效果同样报 `partial`，**argv / 良性行 / 125 契约一字不改**。不准为了启动成功率改成 fail-open，不准默认 `danger-full-access`，不准让 TS 后端改报 `full`。

Spike 结论写进启动器源文件头，与 `windows-acl.ts` 文件头的三条局限并列。

---

## 已知口子

- **无 CI**：真 Windows 上的集成只在开发者机器上跑过。允许 skip 的集成测试等于没有门禁，这是仓库已知欠账。
- **Everyone SID**：即使启动器完美，工作区外若干位置仍可写。产品话术**不得**说「Windows 上与 macOS 一样安全」。
- **ash 语义缺口**：`[[ ]]`、数组、进程替换在 Windows 上不可用，靠系统提示告知，没有机检。
- **Unix 侧空 PATH**：本 change 故意不修。`buildAgentProcessEnv` 只在 `platform === 'win32'` 时填白名单，别的平台返回空表；有人把它用到 darwin 上却指望非空，那是调用方的事。
- **Grep 正则方言跨平台不一致**：见 D-W3。

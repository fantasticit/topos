# Windows 开箱即用：设计裁决

权威背景只读：`openspec/changes/topos-sandbox/design.md`（D1–D11、D13）。本文件**不重开**那些裁决，只补「TypeScript 接缝已落地、原生启动器与宿主装配未接上」这一段，外加「开箱即用」这条新增的验收标准所强迫的决定。

不重开的裁决，碰到时去原文读理由：**D1** 不对 shell 文本做风险分类；**D2** `danger-full-access` 的绕过是调用方显式分支；**D3 / D9** Windows 后端恒报 `partial`；**D5** 查找与命令是两条接缝，查找的退出码 1 不是沙箱故障；**D6** 良性提示按整行精确相等剔除，文案单一来源；**D7** 无可用后端即 fail-closed；**D8** 多候选时功能探针说了算；**D10** 凭证不进 agent 环境，运行器不合并 `process.env`；**组合根是唯一把接缝具体化的地方**；**`@topos/core` 原则上不读环境变量**——已有例外是 `resolveWindowsConfineLauncher` 这种「部署方给出的信任根路径」，`TOPOS_SHELL` 同样由 CLI / host 读入后注入，core 只提供纯函数、`env` 表由调用方传入。

---

## 参照物：deepseek-harness（MIT）

本轮三条裁决改自 `deepseek-ai/deepseek-harness`（下称 DSH）的实现。**读的是源码，不是文章**：

- `apps/cli/config/agent-presets/standard/agent.cordis.yml` —— 按平台开关命令工具
- `packages/shell/pwsh-local/src/resolve.ts` —— PowerShell 可执行文件的解析顺序
- `packages/shell/pwsh-sandbox/README.md` —— 沙箱化 PowerShell 执行器
- `packages/sandbox/sandbox-windows-acl/` —— 受限令牌沙箱（`ffi.ts` / `token.ts` / `grant.ts` / `workspace-sid.ts` / `spawn.ts`）
- `docs/subsystems/sandbox.md`、`docs/tool-catalog.md`

它的许可证是 MIT。本 change **借鉴做法**（D-W1 / D-W2），并**直接依赖它的一个包**
（D-W6：受限令牌启动器）——不抄代码进仓库：抄一份我们体检不了的安全代码，比多一个
依赖更贵。

参照物二是 WorkBuddy 的提示词（`~/Documents/workbuddy_templates/`）：它的命令工具叫 `execute_command`（中立名），Windows 上按 `{% if IsWindows %}` 注入专属安全规则，并明令模型**不要**再套 `cmd /c` / `powershell -Command` 这一层——言下之意壳本身就是 Windows 原生壳。两个参照物在同一件事上一致：**Windows 上不给模型 bash，给它这台机器本来就有的壳，并且把这件事告诉它。**

---

## D-W1（改）：Windows 上讲 PowerShell，工具跟着换名字

### 决定

**不捆绑任何 shell。** Windows 上的命令工具是 PowerShell，且**换一个名字**（`PowerShell`）注册给模型；非 Windows 维持 `Bash`。同一份实现，两个名字与两份描述。

可执行文件解析顺序（`resolveAgentShell`）：

1. `TOPOS_SHELL`：显式分支，绝对路径，原样信任
2. `C:\Program Files\PowerShell\7\pwsh.exe`
3. 宿主 `PATH` 各条目下的 `pwsh.exe`（含 Microsoft Store 安装的执行别名）
4. `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`

argv 形态 `[<exe>, '-NoLogo', '-NoProfile', '-NonInteractive', '-Command']`。`-NoProfile` 与 Unix 侧的 `--norc` 是同一条纪律：部署方的 profile 不许进 agent 的环境。

### 为什么推翻「捆绑 busybox-w32」

第 4 条候选是关键：**Windows PowerShell 5.1 随系统出厂**，落点固定在 `System32`。也就是说「Windows 上有一个能跑的壳」这件事**不需要任何人安装任何东西**，也不需要我们往安装包里塞东西。

上一版裁决要塞一份约 1MB 的 busybox-w32，换来的是：

- 一个**语义残缺**的 ash（没有 `[[ ]]`、数组、`<<<`、`<()`）
- GPLv2 的分发义务（许可证全文 + 源码书面要约，进发布检查单）
- 安装包体积与一条新的供应链
- CLI 侧还要一整套平台化 optionalDependencies

而 PowerShell 这条路上这四项全是零，且 PowerShell 是**完整的语言**而不是残缺方言。唯一的代价是模型要写 PowerShell 而不是 bash。

### 上一版错在哪（记下来，别再犯）

上一版把「PowerShell 当 Bash 工具的壳」否掉了，理由是「工具名变成谎言」。**那个理由本身没错，错在把它当成了否掉 PowerShell 的理由。** 谎言来自「名字说 Bash、实际跑 PowerShell」这个组合，拆掉任何一半都不再是谎言——而拆掉名字那一半比捆绑一个二进制便宜得多。

DSH 的做法就是拆名字（`apps/cli/config/agent-presets/standard/agent.cordis.yml`）：

```yaml
- id: tool-bash
  disabled: !!js process.platform === 'win32'
- id: tool-pwsh
  disabled: !!js process.platform !== 'win32'
```

WorkBuddy 的做法是干脆用中立名 `execute_command`，一个名字通吃三平台。

**本 change 选 DSH 那条**（按平台换名，而不是全平台改中立名）：中立名要求 Unix 侧也跟着改，而 Unix 侧现在是好的——改名会让所有既有会话日志里的 `Bash` 与新工具表对不上，还会让提示词缓存整体失效。**坏的那个平台承担改动，好的那两个平台一动不动。**

### 代价，说清楚不粉饰

- 模型在 Windows 上产出的是 PowerShell，不是 bash。工具描述里必须写明：路径是原生 `C:\...` 形态，环境变量读 `$env:NAME`，且**每次调用是一个全新进程**（cwd、变量、函数都不跨调用保留）。
- **退出码语义待真机验证**：`pwsh -Command` 把最后一条原生命令的 `$LASTEXITCODE` 作为自己的退出码，但边界情形（抛异常、被强杀）与 bash 不同。DSH 的工具文档记着「Windows 上被强杀的命令结算成 `[exit code: 1]` 且没有信号标记」。这条在真机验证之前不许写进我们的工具描述。
- **不做命令文本翻译层**——那是 D1 禁止的「理解意图」的近亲，且永远跟不上。
- 第 4 条候选是 Windows PowerShell **5.1**（`powershell.exe`，不是 `pwsh.exe`），语言版本比 7 老；把它当兜底而不是首选正是这个原因。

### 不选的其它路

- **捆绑 busybox-w32 / MSYS2 bash**：见上。MSYS2 还额外带一层 `/c/...` 路径模拟，与「工作区根是 Win32 路径」直接打架。
- **WSL**：要用户安装；且工作区与沙箱授权都是 Win32 路径，进 WSL 会错根。
- **`cmd.exe`**：语言能力太弱，且 DSH / WorkBuddy 两边都没选它。
- **保持 `Bash` 名字、底下跑 PowerShell**：这才是那个谎言。

---

## D-W2（改）：工作区 ACE **常驻**，身份由工作区路径确定性派生

### 决定

- 工作区的写授权 ACE **加了就不撤**。它是跨实例的复用缓存。
- 授权用的 SID **由工作区规范路径确定性派生**，因此「同一个工作区」在同一台机器上永远是同一个身份，重复授权是幂等的：读当前 DACL，发现同一条 ACE 已在就直接跳过。
- 临时区是**另一个 SID**：每个「活会话 × 工作区」对拿一个随机私有目录与从该路径派生的 SID，用完撤销。**环境临时区根目录（`os.tmpdir()`）从不授权**，启动器把子进程的 `TMP` / `TEMP` 改写到那个私有目录。
- 崩溃残留不做自愈扫描：身份就是路径，下次进同一个工作区直接命中同一条 ACE；临时区那条是惰性垃圾，没有任何令牌再持有它。

### 为什么推翻「启动器负责加与撤」

两条实测证据，都来自 DSH 的 `packages/sandbox/sandbox-windows-acl/README.md`：

1. **首次授权要在整棵树上 eager 传播，大工作区要几分钟。** 加一次撤一次，等于把这个代价乘上运行次数。上一版裁决把它当成一次性成本，那是错的。
2. **撤不干净。** POC 文档给的手工清理 `icacls <dir> /remove '*S-1-4-…'` 在该平台上以 `ERROR_NONE_MAPPED`(1332) 失败。上一版计划的「下次启动扫描无主 ACE 并清掉」在平台层面就走不通。

上一版担心的是「往用户目录里撒 ACE 没人回收」。确定性 SID 直接消解了这个担心：**每个工作区最多一条 ACE，重启、换会话、崩溃恢复都命中同一条，不会累积。** 真正需要回收的是临时区那条，而它本来就是可撤销的。

### 谁来实现这套生命周期

**Win32 部分不由我们实现**：被依赖的库已经是这个形态（确定性工作区 SID + 常驻 ACE +
每次一个私有临时子目录与可撤销 SID）。Topos 只维护一层参数入口，把策略的多目录
白名单交给该库，并把 `--temp` 给成**根**而不是授权目标。见 D-W6。

`confine(argv, policy)` 仍是纯函数、仍返回 argv；授权的物化与撤销都发生在启动器
进程内部，接缝这一侧看不见。**但 argv 的形状换成了那个 runner 的**——上一版说的
「一字不改」在 D-W6 里被推翻，理由见那一节。

---

## D-W6（新，本轮已落地）：启动器**依赖**别人的实现，不自己写

### 决定

不新建 `packages/topos-confine`，也**不抄那 2500 行 Win32 代码**。直接依赖
`@deepseek-ai/dsh-sandbox-windows-acl`（MIT）的库入口——它用 koffi 从 Node 发
`CreateRestrictedToken` / `CreateProcessAsUser`。Topos 自己只保留一个薄 Node 参数入口，
把运行策略里的多目录白名单传给该库。

登记为 `@topos/core` 的 **`optionalDependencies`**：非 Windows 的部署装不上也不影响
任何东西，后端如实报告不可用。桌面 sidecar 的包树把它与 koffi 一并铺进去。

### 为什么依赖而不是照抄

**我们验证不了它。** 这套东西的正确性只在真 Windows 上现形，而它的每一个常量
（结构体偏移、SID 形态、`0xC0000142` 那类失败）都要拿头文件对过。抄一份的下场是
拥有一份自己没能力体检的安全代码——而且是**安全**代码：它错的方式是悄悄放行。

它自身也是一次移植（`huoyaoyuan/windows-acl-restrict-poc`），且移植时修掉了原 POC 的
fail-open（不检查任何返回值，`CreateRestrictedToken` 失败就拿完整令牌照跑）。

代价：多一个我们不控制的运行时依赖，且它处于 developer preview（版本**钉死**，
不用范围号）。这条代价明确记进「已知口子」。

### 契约随之改成它的（**这是对上一版「一字不改」的推翻**）

上一版说 argv 形状、良性行、退出码闸门一字不改。那条现在作废，理由很简单：
**那份 argv 从来没有任何实现**——`topos-confine.exe` 不存在，因此改它的代价只有
我们自己的用例，没有任何在跑的东西会坏。硬让别人的 runner 迁就一个没人实现过的
契约，才是把成本花在错的地方。

新契约（Topos 薄入口）：

```
<node> <runner.js> --mode <read-only|workspace-write> --workspace <dir> [--writable <dir>]... --temp <root> -- <payload...>
```

- **失败签名** `windows-acl-run: ` + 退出码 **127**（不再是 `topos-confine: ` / 125）。
- **成功路径一行都不打**，因此没有良性整行要剔除。D6 那条规矩在此后端上无事可做，
  但规则字段保留——换一个会打提示的 runner 时它就要用上。
- 退出码闸门与致命签名仍然**合取**，且在这里有具体用途：runner 的清理失败也打同一个
  前缀（`windows-acl-run: cleanup: …`），但那时进程以**载荷的**退出码收场，因此不会被
  误报成「命令没执行」。
- **`--temp` 给的是根，不是授权目标**：runner 在它下面开一个本次专用的私有子目录、
  派生可撤销的 SID、并把子进程的 `TMP` / `TEMP` 改写过去。**环境临时区根从不被授权**
  ——这正是 D-W2 要的形态，由它现成实现。
- **语言环境改由环境表带**：这个 runner 没有 `--setenv`，它把自己的环境原样传给子进程。
  `LC_ALL` / `LC_MESSAGES` 因此进 `buildAgentProcessEnv`，效果相同且少一处方言。

### 多目录白名单由薄入口完整表达

`--writable` 可重复出现。`workspace-write` 把工作区列入白名单；`read-only` 本身不授权
工作区，但仍可授权派生运行明确需要的交付目录。**工作区根与额外目录不共用 SID**：
只有工作区根使用确定性工作区 SID 与常驻 ACE；额外目录使用从本次随机私有目录派生的
SID，通过 `AclWriteGrant` 登记为可撤销授权，子进程结束后逐一撤销。否则同一工作区后续
运行仍携带相同 SID，会得到所有历史额外目录的权限并集。路径不存在、不是目录或 ACL
授权失败仍以 `windows-acl-run: ` + 127 fail-closed；清理失败单独打印 `cleanup` 诊断，
但保留载荷真实退出码，不能把已经执行的命令误报成 `never-ran`。

### 拒绝方言要认 PowerShell 的措辞

Windows 上的命令工具就是 PowerShell（D-W1），它（经 .NET）说的是
`Access to the path 'C:\x' is denied.`——与 Win32 那句 `Access is denied.` **不是同一个
字符串**。只登记后者会漏掉绝大多数真实拒绝，而漏掉的后果是把一次「沙箱正常工作」
读成一次普通命令失败。

### 必须照搬的硬事实（DSH 踩过，写进本后端文件头）

- 受限 SID 列表**必须**保留 logon SID 与 `Everyone`：拿掉即 `0xC0000142`，CNG 还会让
  PowerShell 崩（`0xE0434352`）。**这正是 `partial` 的来源。**
- `Authenticated Users` 两个模式都不放：代价是 WMI / CIM 不可用（`0x80041003`），
  收益是关掉 `C:\` 根建树那条逃逸。**这是契约，要写进工具描述，不是靠提示词许诺。**
- **控制台隔离做不到**；子进程与宿主共用控制台，stdio 走管道不受影响。
- 被授权的目录必须归调用者所有（所有者隐含的 `WRITE_DAC` 才是不提权也能改 DACL 的依据）。

### 被否掉的其它机制（DSH 已评估，我们不重做）

- **mxc process-container**：OS 下限要 Windows 11 24H2，且任意路径读要对宿主 DACL 大范围写。
- **AppContainer**：做不到任意路径读。

---

## D-W3：查找走 `WorkspaceFs`，不 spawn 任何 Unix 二进制

（本轮不变，已落地。）

Windows 默认不再构造 `/usr/bin/find` / `/usr/bin/grep`。**不**在 `src/tools/` 里 import `node:fs`（碰盘只经端口），也**不**新写 walker：`WorkspaceFs.listFiles` 已经递归普通文件、不跟随符号链接、按路径排序。引擎只消费 `listFiles` + `readBytes`。

匹配语义必须与现 POSIX 缺省同形：

- **Glob**：`find -path` 的 `*` **跨越路径分隔符**（不带 `FNM_PATHNAME`），所以 `*.ts` 是「任意深度下以 `.ts` 结尾」。**禁止**用只匹配 basename 的常见 glob 实现。
- **Grep**：递归、逐行，输出 `相对路径:行号:内容`；含 NUL 的文件视为二进制跳过（对应 `grep -I`）。正则按 JavaScript `RegExp`。
- **无匹配**仍 `ok: true`；越界路径仍走 `guardWorkspacePath`。
- 超时报 `search-failed`，**不得**假称无匹配。

已知不一致：JS `RegExp` 与 POSIX grep 的 BRE 不同，同一个 pattern 跨平台可能不同结果。已写进 README。

不选的路：`find.exe`（Windows 的 find 是找字符串）；PowerShell `Get-ChildItem`（多一层转义、语义对不齐、又把查找绑回退出码）；捆绑 `rg.exe`；用 Git 自带的 find/grep。

---

## D-W4：环境白名单要「最小可用」，不是「最小」

（本轮基本不变，一处随 D-W1 调整。）

`topos-sandbox` D10 与运行器契约不变：传入的 `env` 就是完整表，不合并 `process.env`。但空表在 Windows 上等于所有 Win32 程序都找不到系统目录。

Windows 表的构成：

- `SystemRoot` / `WINDIR`：来自宿主对应键，缺则 `C:\Windows`
- `SystemDrive`：来自宿主或从 `SystemRoot` 推出
- `TEMP` / `TMP`：**由启动器改写成本次的私有临时目录**（D-W2）。宿主构造的表里给出的是缺省值，启动器有最终决定权。
- `PATH`：`${SystemRoot}\System32`、**`${SystemRoot}\System32\WindowsPowerShell\v1.0`**（兜底那个 PowerShell 就在这儿）、`path.dirname(process.execPath)`（当前 Node），外加**从宿主 PATH 中探测到确实存在 `git.exe` / `node.exe` 的那些目录**
- `USERPROFILE` / `APPDATA` / `LOCALAPPDATA` / `HOMEDRIVE` / `HOMEPATH`：**复制**
- 键名匹配 `/key|token|secret|password|credential/i` 的条目：**一律不复制**

（原「捆绑 busybox 所在目录」一项随 D-W1 撤销。）

### 为什么复制 `USERPROFILE` 这一类，而不是全砍

砍掉它们**不换来任何安全收益**：这个后端根本不限制读（`windows-acl.ts` 文件头原话：「读取不受限、出站网络不受限」），受限进程照样能去 `C:\Users\<me>\` 底下翻——把 `USERPROFILE` 拿掉只是让它多写一行代码去猜同一个路径。代价却是真的：没有它 git 读不到全局配置，没有 `APPDATA` npm 找不到 prefix。

D10 管的是**凭证**，不是用户目录路径。按键名正则剔除凭证是对 D10 的正确落实；砍掉路径键不是。

---

## D-W5：命令能力不可用时在**会话开始前**降级

（本轮不变，已落地。）

缺沙箱或缺壳时**不装命令工具**，并在运行开头把该配什么说出来，而不是等模型去调、然后以 `never-ran` 终止整轮。

这**不违反 D7 的 fail-closed**：fail-closed 禁止的是「沙箱不可用却照样不受限地执行」。不提供该能力与之相反——它连执行的机会都不给。

---

## 对上游方案的两条事实修正

**`topos doctor` 在 Windows 上不会误报。** 上游方案说 `collectSandboxFacts` 的 `['/bin/true']` 载荷会让 doctor 误报——不会：那条载荷**从不执行**，`confine` 是纯函数。**但**将来加功能探针（D8）时这里必须换成按平台的载荷——这句话已写进源码。

**`bash -c` 会读部署方的 `.bashrc`。** 实施中撞出来的，推翻了 `tools/bash.ts` 文件头的第 2 条性质。根因：Node 在 macOS 上给子进程的 stdio 管道是 **socketpair**（`/dev/fd/0` 显示 `srw-rw-rw-`），bash 的 `isnetconn(0)` 因此恒真，把自己当成被 rshd/sshd 启动的，非交互也读 `~/.bashrc`。剔除 `BASH_ENV` / `ENV` 挡不住，`--norc` 能。已修。PowerShell 侧的对应物是 `-NoProfile`。

---

## 已知口子

- **无 CI**：真 Windows 上的集成只在开发者机器上跑过。允许 skip 的集成测试等于没有门禁。
- **启动器是别人的包，且处于 developer preview**（`0.1.0-rc.7`，版本钉死不用范围号）。
  上游明说会有破坏性变更。我们对它只有 argv 契约这一层的机检——真行为要靠第 7 节。
- **koffi 是原生依赖**：ABI 漂移的后果是内存损坏而不是编译错误。上游在模块加载时把
  结构体尺寸与一个 C++ 探针的 static assert 对齐，我们**没有**复核那道闸门是否在
  发布产物里生效。
- **PowerShell 退出码与强杀语义未在真机验证**：见 D-W1。验证之前不许写进工具描述。
- **Everyone SID / 硬链接**：即使启动器完美，工作区外若干位置仍可写。产品话术**不得**说「Windows 上与 macOS 一样安全」。
- **WMI / CIM 在受限模式下不可用**：`Authenticated Users` 不在受限列表里的直接后果，属于契约不是缺陷。
- **首次授权在大工作区上会阻塞数分钟**（eager 传播），每个工作区每台机器一次。
- **`env` 那条接线没有机检**：`buildAgentProcessEnv` 在非 win32 返回空表，而空表正是接线之前的行为。
- **`createJobManager` 全仓没有调用者**：本 change 把它的 `shell` 改成必填，堵住了「作业悄悄用另一个壳」，但「作业面根本没接上」没修。
- **Grep 正则方言跨平台不一致**：见 D-W3。
- **Unix 侧空 PATH**：本 change 故意不修。

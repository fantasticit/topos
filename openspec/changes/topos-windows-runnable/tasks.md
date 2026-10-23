## 1. 查找引擎（不依赖启动器，可先交付）

- [x] 1.1 Red：`createWorkspaceSearchEngine` 的 Glob 对 `src/a.ts` + `lib/b.ts` 与模式 `*.ts` 必须两条都命中（`find -path` 的 `*` 跨分隔符）
- [x] 1.2 Red：Grep 输出 `相对路径:行号:内容`；含 NUL 的文件不出现在命中里；无匹配时 `exitCode` 为 1 且工具仍 `ok: true`
- [x] 1.3 Green：实现 `src/tools/search-fs.ts`（只消费 `WorkspaceFs.listFiles` / `readBytes`，**不 import `node:fs`**）
- [x] 1.4 Red：`SearchToolOptions` 同时给 `commands` 与 `engine` 时 `commands` 优先
- [x] 1.5 Green：`search.ts` 接收 `engine`；`registry.ts` 加 `searchEngine`
- [x] 1.6 Red：组合根传入 `platform: 'win32'` 且未给 `searchCommands` 时，Glob **不**调用 `searchRunner`（变异：假 runner 记录 argv，断言未被调用）
- [x] 1.7 Green：`composition/tools.ts` 按平台注入引擎；平台由参数注入，单测不读真实 `process.platform`
- [x] 1.8 Red：越界 path 仍返回 `path-outside-workspace`；超时返回 `search-failed` 而非「无匹配」

## 2. 壳解析（D-W1，**本轮改**）

上一版按「捆绑 busybox」实现，已落地的部分要按 PowerShell 重做。

- [x] 2.1 Red：`TOPOS_SHELL` 优先于一切；相对路径与空串视为未配置
- [x] 2.3 Red：非 win32 返回 `['/bin/bash','--norc','-c']`；解析不成功时 `found: false`，构造期**不抛**
- [x] 2.5 Red：登录标志（`-l` / `--login` / `-lc`）仍由命令工具构造期拒绝——本函数不得绕开它
- [x] 2.6 Green：`work/job.ts` 删掉 `['/bin/sh','-c']` 第二套缺省，改吃同一份解析结果
- [x] 2.7 Wire：CLI `runtime.ts` 与 host `run-driver.ts` 的 `createAgent` 传入 `shell`（变异已做：删掉该行，`topos-host/test/agent-shell-wire.test.ts` 变红）
- [x] 2.9 Red：win32 解析顺序是 pwsh 7 → 宿主 `PATH` 里的 `pwsh.exe` → `System32\WindowsPowerShell\v1.0\powershell.exe`；**候选表里没有任何 bash**
- [x] 2.10 Red：win32 的 argv 是 `[<exe>, '-NoLogo', '-NoProfile', '-NonInteractive', '-Command']`；`-NoProfile` 缺席即失败（它是 `--norc` 的对应物）
- [x] 2.11 Red：兜底那条必然存在——`System32` 的 5.1 随系统出厂，因此 win32 上 `found` 只在该文件也不在时才为假
- [x] 2.12 Green：重写 `src/node/agent-shell.ts`；删掉 `WINDOWS_SHELL_ENV`（不再有捆绑件）
- [x] 2.13 `TOPOS_SHELL` 的 README 说明改写：Windows 缺省是系统自带 PowerShell，不是捆绑的 busybox

## 3. 进程环境（D-W4）

- [x] 3.1 Red：Windows 表含 `System32`；不含 `TOPOS_MODEL_API_KEY`；宿主表里有 `API_TOKEN` 也不拷
- [x] 3.2 Red：`USERPROFILE` / `APPDATA` **要**拷（与上游方案相反，理由见 D-W4）
- [x] 3.3 Red：宿主 PATH 里不存在 `git.exe` 的目录不得进白名单（探测式，不是继承）
- [x] 3.4 Green：实现 `src/node/agent-env.ts`；非 win32 返回空表
- [x] 3.5 Wire：CLI 与 host 的 `createAgent` 传入 `env`。**没有机检**——见「已知口子」
- [x] 3.6 Red：`PATH` 里要有 `${SystemRoot}\System32\WindowsPowerShell\v1.0`（兜底那个 PowerShell 就在那儿）
- [x] 3.7 `shellDir` 一项随 D-W1 撤销（不再有捆绑件目录）

## 4. 命令工具换名（D-W1，**本轮新增**）

- [x] 4.1 Red：`platform: 'win32'` 时工具表里是 `PowerShell` 而不是 `Bash`；其余平台反过来
- [x] 4.2 Green：`tools/bash.ts` 抽出共享工厂，导出 `createBashTool` / `createPowerShellTool`（**一份实现、两个名字与两份描述**）
- [x] 4.3 Red：PowerShell 工具的描述必须说明：原生 `C:\...` 路径、`$env:NAME` 读环境变量、**每次调用是全新进程**（cwd / 变量不跨调用）
- [x] 4.4 Green：把按名字等值判断命令工具的四处改成按集合判断——`topos-host/src/boundary.ts`（批量删除守卫）、`topos-host/src/budget.ts`（`PROCESS_TOOLS`）、`topos-app/src/process-names.ts`（`PLAIN_TOOL_OUTPUT`）、`topos-cli/src/commands/scaffold.ts`（专家模板的工具清单）
- [x] 4.5 Red：变异——把其中任一处改回等值判断，Windows 装配用例必须红（已做：`topos-host/test/command-tool-consumers.test.ts`，两处各变异一次，各红 1–2 条）
- [x] 4.6 `DEFAULT_TOOL_NAMES` 按平台取；`bashTool: false` 的降级路径对两个名字同时成立

## 5. 受限令牌启动器（D-W2 + D-W6，**本轮改：依赖而不是自写**）

原计划的 `packages/topos-confine`（Rust bin）**取消**；也不把 Win32 代码抄进仓库。

- [x] 5.1 依赖 `@deepseek-ai/dsh-sandbox-windows-acl` 的 `./runner`，登记为 `@topos/core` 的 `optionalDependencies`，**版本钉死**（developer preview）
- [x] 5.2 `windows-acl.ts` 的 argv 换成那个 runner 的契约：`--mode` / `--workspace` / `--temp` / `--`
- [x] 5.3 失败归因换成它的签名：`windows-acl-run: ` + 退出码 **127**；成功路径无良性行
- [x] 5.4 清理失败打同前缀但退出码是载荷的 → 合取闸门保证它不被误判为「命令没执行」（有用例）
- [x] 5.5 拒绝方言补上 PowerShell / .NET 的 `Access to the path …`——只认 Win32 那句会漏掉绝大多数真实拒绝
- [x] 5.6 语言环境改由 `buildAgentProcessEnv` 带（那个 runner 没有 `--setenv`）
- [x] 5.7 `extraWritableRoots` 表达不了 → **当场拒绝**，不静默丢掉
- [x] 5.8 启动器解析改成 argv（`[<node>, <runner.js>]`）：显式环境变量优先，其次从本包安装树解析
- [x] 5.9 桌面 sidecar 的包树铺进 runner 与 koffi；打包测试断言 `lib/runner.js` 在
- [x] 5.10 依赖黑名单补上 `optionalDependencies`——这条规矩此前不看那个字段，是个真口子（变异验过）
- [ ] 5.11 Spike：真 Windows、**未提权**用户上验证能起载荷，且工作区外写入被拒
- [ ] 5.12 复核上游那道 ABI 闸门（结构体尺寸与 C++ 探针 static assert 对齐）在**发布产物**里是否生效

## 4b. 换名的连带面（实测撞出来的回归）

Windows 用户实测：`subagent_start researcher` 报「专家 researcher 声明了未注册的工具：
Bash」。根因是第 4 节的改名——**凡是把工具名当数据用的地方都被platform 耦合了**，
而第 4 节只扫到了代码里的四处，漏了**数据**里的。

- [x] 4b.1 Red：内置专家在 `powershell` 方言下解析不出来（`test/composition/builtin-expert-tools.test.ts`，已复现原错误）
- [x] 4b.2 Green：`resolveExpertConfig` 把命令工具的两种拼法对到本次注册的那一个；**专家配置是可移植数据**，不能要求用户按平台各写一份
- [x] 4b.3 落进 `toolNames` 的是**注册名**而不是配置里的拼法——下游 `selectTools` 按它去工具池挑，拿配置名去挑在 Windows 上一个都挑不到
- [x] 4b.4 本机一个命令工具都没有时**丢掉**它（D-W5 的降级），不把有意的降级变成硬失败；这是该函数唯一一处静默丢弃，拼错的名字仍然抛
- [x] 4b.5 `COMMAND_TOOL_NAMES` 挪到 `tools/types.ts`（词汇表），`src/expert/` 才引得到它的值而不必依赖装配函数
- [x] 4b.6 桌面界面的工具标签补 `PowerShell`——少这一条不报错，只是显示英文名
- [ ] 4b.7 **会话重放**：Windows 上重放一份在 macOS 上录的会话，历史里是 `Bash` 的工具调用而工具表里只有 `PowerShell`。后果未验证，先记着

## 6. 诊断与降级（D-W5）

- [x] 6.1 ~~`doctor` 探针载荷平台化~~ **不需要**：那条载荷从不执行（`confine` 是纯函数），`/bin/true` 在 Windows 上不构成误报。上游方案这一条判断错了。已在源码里写明「将来加功能探针（D8）时这里必须换成按平台的载荷」，防止下一个人踩。
- [x] 6.2 Red：`sandboxRemedyOf('win32')` 不再声称 Glob / Grep 需要启动器
- [x] 6.3 Red：沙箱探测不可用时工具表里**没有**命令工具，且 Read / Glob / Grep 仍在
- [x] 6.4 桌面 UI 走已有的 `notice` 投影（`notice-fields.ts` 只认顶层 `code`），沿用 `SANDBOX_REMEDY` 这个码，因此不需要改前端
- [x] 6.5 壳缺失的补救句随 D-W1 改写：Windows 上不再提「安装包本该带一份」，改为「连系统自带的 PowerShell 都找不到」这一档

## 7. 真机验收（允许 skip，但要如实记）

- [ ] 7.1 只读策略下向工作区外写文件失败，stderr 命中本后端方言之一
- [ ] 7.2 载荷退出后临时区那条 ACE 已撤销；工作区那条**仍在**（它是复用缓存，按 D-W2 不撤）
- [ ] 7.3 干净 Windows（未装 Git / WSL / MSYS2 / PowerShell 7）上查找与命令两类工具都能跑
- [ ] 7.4 **PowerShell 的退出码语义**：非零退出、抛异常、被强杀三种情形各自结算成什么，据实写进工具描述（验证前不许写）

## 8. 两轮独立评审的发现（本轮处理情况）

按 `control/rules/llm-as-judge.md`：作者不当自己产物的唯一评委，另派两个全新上下文的评委
（正确性 / 安全各一），不喂结论，取并集。两位**独立地**抓到同一批四条，各自又抓到
一条对方没看到的。

**已修（都有用例，且都做过变异检验）**

- [x] 8.1 `locateWindowsConfineRunner` **会爬出安装树**：Node 的模块解析上溯到文件系统根，
      攻击者在任意上层种一个同名包即可把沙箱启动器换成自己的脚本，而 topos 照旧上报
      `enforcement: 'partial'`。Windows 上 `C:\` 根的默认 DACL 给 `Users` 建目录权，
      **不需要提权**。已加包含性校验；用例造真实目录结构验，变异（去掉校验）即红
- [x] 8.2 `supports()` 只验 `launcherArgv[0]`——那是 `process.execPath`，等于只验「有没有 node」。
      runner 配错时后端谎报可用，`node <不存在>.js` 退 1 → 闸门不过 → 归因成
      「你的命令失败了」，而真相是沙箱压根没起来。已改成验每一项
- [x] 8.3 `DEFAULT_TOOL_KINDS` 漏了 `PowerShell`：命令调用的类别退化成 `other`，
      而这个类别**随事件进只追加的会话日志**——等于往日志里写一条错的事实
- [x] 8.4 那条自称穷尽的「凡是对命令工具做点什么的地方」用例只覆盖两处。改成**机械枚举**：
      剥掉注释后按词元扫 `packages/*/src`。**它一度扫不到自己该抓的那个文件**（`Bash: 'exec'`
      是不带引号的对象键，而判据是字符串字面量），变异检验当场捅破，已改
- [x] 8.5 凭证正则是死代码，而「验证」它的那条用例恒真（断言的是被入参覆盖的 `TEMP`）。
      断言挪到有区分力的那一层：**白名单本身**——往 `COPIED_KEYS` 加一个像凭证的键当场红
- [x] 8.6 CLI 没接 D-W5 降级，Windows 上仍是「第一次调命令终止整轮」且一句话都没有。
      判定挪进 core 两个宿主共用，措辞各留各的；CLI 现在也发 `SANDBOX_REMEDY`
- [x] 8.7 清理失败那条注释把「合取」说成了「不可能」——载荷自己恰好退 127 时会误判。
      注释改成如实，并补用例钉住这个**已知**误判
- [x] 8.8 `sandboxUsable` 的裸 `catch` 把 `INVALID_WORKSPACE_ROOT` 一类也读成「没有沙箱」，
      用户会拿到一句指向无关处的补救。已收窄到只认 `SANDBOX_UNAVAILABLE`
- [x] 8.9 陈旧文档：`commands/config.ts`（被 README 宣布为契约唯一真相来源）与
      `run-driver.ts` 里还写着 busybox 与 `TOPOS_WINDOWS_SHELL_EXE`（全仓不存在的变量）
- [x] 8.10 专家同时声明两个拼法时 `toolNames` 出现重复项（自评发现）

**未修，如实记账**

- [ ] 8.11 **Grep 的 ReDoS**：`new RegExp(模型给的 pattern)` + `Deadline` 只在文件之间检查。
      灾难性回溯会把 sidecar 的事件循环钉死，`timeoutMs` 完全无效——旧路径是子进程 +
      SIGKILL，管得住。**这是本次改动在 Windows 上引入的回归**，可由提示注入触发
- [ ] 8.12 `collectGrep` 对每个文件整份 `readBytes` 再判二进制；`grep -I` 是流式的。
      工作区里一个几 GB 的文件就是一次 OOM
- [ ] 8.13 `collectGlob` / `collectGrep` 的墙钟在 `listFiles` **之后**才起作用，
      带 `node_modules` 的树可以远超 `timeoutMs` 且没有取消通道
- [ ] 8.14 `collectGrep` 静默吞掉读失败，对一棵没扫完的树给出自信的「无匹配」
- [ ] 8.15 两个宿主的平台分支硬读 `process.platform`，没跟上 `ToolSuiteConfig.platform`
      那条先例——于是 `buildAgentProcessEnv` 的接线在开发机上与「根本没接」不可区分
- [ ] 8.16 前端 `process-names.ts` 抄了一份命令工具名（引不到 Node-only 的 `./deploy`）。
      工具名本来就是协议数据，该住 `protocol/`
- [ ] 8.17 `commandCapabilityOf` 的 `confinable: false` 是死分支：本仓没有绕过接缝的消费者，
      `createBashTool` 永远调 `confine`。要么删，要么真给出那条路
- [ ] 8.18 `host.tempDirs` 多于一项时只有 `[0]` 进 `--temp`，其余被当作「已表达」过滤掉——
      那正是 D-W6 声称禁止的静默丢弃。今天不可达（Windows 上只会有一项）
- [ ] 8.19 新依赖带两个**非可选** peer（`cordis` 自称 "Meta-Framework"），
      而 5.10 那条闸门只看本包 manifest，传递依赖不在射程内
- [ ] 8.20 `topos-app` 的四条用例在 `--coverage` 下超时（不带覆盖率耗时 4.6–5.0s，
      默认超时 5s）。**既有脆弱**，非本次改动引入，但 `pnpm -r run test:coverage` 因此不绿

## 9. 「子进程跑不起来」那一整串（用户真机实测，两人各自耗尽预算）

用户在真机上为了拿一个 `node -v` 试了五种写法；`npm` / `jest` / esbuild / vite
整条链断掉。裁决是**放宽沙箱、允许子进程 spawn，且子进程必须继承同一套限制**。

### 9.1 调查结论：第一个假设被证伪了

- [x] 9.1 **本仓库没有任何一处禁止子进程创建。** 三个后端只收窄文件写效果
      （`seatbelt.ts` 的策略正文只有 `(allow default)` + `(deny file-write*)`，
      bwrap 明确不带 `--unshare-pid`，`windows-acl.ts` 没有 job object），
      `process-runner.ts` 也不做进程组隔离。全仓 `seccomp` / `job object` /
      `denySpawn` 零命中。**「放宽」在我们这一侧无处可放**——去查清楚这件事本身
      就是本节的产出。
- [x] 9.2 Windows 上 `spawn EPERM` 的机制在**被依赖的那个 runner 里**，而且上游
      自己把它逐字写进了源码注释（`lib/types/token.js` 的 `setTokenDefaultDaclGrant`）：
      受限令牌**原样继承用户的默认 DACL**，而那份 DACL 不含任何受限 SID，于是受限
      进程新建的每一个内核对象（Node 的 stdio 命名管道就是）在创建时过不了
      `WRITE_RESTRICTED` 的第二遍检查，`ERROR_ACCESS_DENIED` 到 Node 手里就是
      `spawn EPERM`。上游的修法是把一个**受限 SID** 的全权 ACE 并进令牌的默认 DACL。
      **这个修法在我们钉死的 `0.1.0-rc.7` 里已经在，且 `AclSandbox.init()` 真的调它。**
      因此用户那份日志对应的是一个更早的构建（`agent-env.ts` 与 runner 都还没接上的
      那一版）。**这条在 macOS 上验不了，只能靠读上游源码断言。**
- [x] 9.3 **`PATHEXT` 缺席才是那五次试错的根因**，而它在**我们**的环境表里。
      PowerShell 判断一个文件是「应用程序」还是「文档」，唯一依据是它的扩展名在不在
      `PATHEXT` 里（`NativeCommandProcessor.IsExecutable`）。这张表里没有 `PATHEXT`，
      于是 `node.exe` 被判成**文档**，PowerShell 改走 `UseShellExecute` 去「打开」它
      ——**那条路无法重定向 stdout**。用户实测到的三条由此全部落地，一条不剩：- `& "C:\…\node.exe" -v` → 退出码 0、输出为空（ShellExecute 拿不回 stdout）；- `… | Out-String` → `无法在管道中间运行文档: node.exe`（就是这条判定的报错原文）；- `Start-Process` → `Access is denied`（ShellExecute 在受限令牌下被拒）。
      而第五种写法 `ProcessStartInfo` 之所以能拿到版本号，正因为它**绕开了 PowerShell
      的命令发现**。同一个缺席还解释 `'jest' is not recognized`：`.bin` 下的入口全是
      `.cmd`，按裸名解析同样要过 `PATHEXT`。
      **这条只在真 Windows 上能最终确认；上面是按 PowerShell 的公开行为推的。**

### 9.2 落地

- [x] 9.4 Red → Green：环境表补 `PATHEXT`（Windows 缺省值，宿主配过以宿主为准）、
      `COMSPEC`（由 `SystemRoot` 确定性构造，不去 `PATH` 里搜）、`PSModulePath`
      （只给系统那一条，不整表继承宿主的）、以及六个**只有宿主知道**的机器事实键
      （`PROCESSOR_ARCHITECTURE` / `NUMBER_OF_PROCESSORS` / `ProgramData` /
      `ProgramFiles` / `ProgramFiles(x86)` / `CommonProgramFiles`）。
      判据仍是 D-W4 那条：**键逐个列名，目录要有证据**。
      变异三次（删 `PATHEXT`、`COMSPEC` 落点写错、删六个拷贝键），分别红 2 / 1 / 1 条。
- [x] 9.5 Red → Green：**子进程继承同一套限制**的跳闸用例
      （`test/exec/child-inheritance.test.ts`）。包装层的充分必要条件只有一条——
      **载荷必须整条落在启动器的载荷位**，而不是「只包 argv[0]、参数跟在后面」。
      后者在四个后端上都能跑通、也不会有任何既有断言变红，却会让 `sh -c "…"` 里
      派生的每一层都跑在限制之外。四个后端各两条确定性用例（逐 token 原样 + shell
      字符串不被展开），外加**真内核**的端到端两条：经 `Bash` 工具跑，壳再派生一层
      去写工作区之外照样被拦、写工作区之内照样放行。
      变异三次（Seatbelt 只包第一层、windows-acl 只包第一层、Seatbelt 策略去掉
      `(deny file-write*)`），分别红 4 / 2 / 1 条。
- [x] 9.6 「怎么调」的裁决：**放在命令工具的描述里**（`Dialect.description`）。
      三条候选各自被否掉的理由记在 `test/tools/powershell-dialect.test.ts` 文件头：
      工具层封装被 D-W1「不做命令文本翻译层」直接挡住；提示词那七节是跨平台共享且
      全部恒启用的，为一条平台方言重新撑开刚清空的 `PROMPT_FLAG_NAMES` 不划算；
      `TOPOS_RUNTIMES` 是机器可解析的键值串，掺进散文就不是那个东西了。
      描述新增三句：不要再套 `cmd /c`、`npm`/`npx`/`.bin` 是批处理、写文件的编码坑。
      顺带修掉描述里一个**指向不存在参数**的说法（原文让模型「传 path 参数」换目录，
      而这个工具的入参只有 `command` 与 `timeoutMs`）。变异三次，各红 1 条。

### 9.3 放宽 spawn 之后**不会**自动消失的（逐条核实）

| 用户实测到的                                           | 现在怎样                                                                                                                                                                       |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `node -v` 找不到（PATH 里没有 nodejs / System32）      | **已消失**：`buildAgentProcessEnv` 无条件加 `System32`，并探测宿主 `PATH`                                                                                                      |
| `&` 调用退出码 0、输出为空                             | **应已消失**（9.3 的 `PATHEXT`）——**真机未复验**                                                                                                                               |
| `无法在管道中间运行文档: node.exe`                     | 同上                                                                                                                                                                           |
| `Start-Process` → `Access is denied`                   | **仍在，且是契约**：ShellExecute 在受限令牌下不可用，改用 `&` 或 `ProcessStartInfo`                                                                                            |
| `cmd /c` 嵌套引号把路径和参数粘一起                    | **仍在**（cmd 的解析规则），已写进工具描述劝阻套壳                                                                                                                             |
| `.npmrc` 写中文路径变 `??`                             | **仍在**（模型自己选的 `-Encoding ASCII`），已写进工具描述                                                                                                                     |
| `Set-Content -Encoding UTF8` 带 BOM 让 Python 解析失败 | **仍在**（5.1 的行为），已写进工具描述                                                                                                                                         |
| `Add-Type` 内联 C# 时中文路径跨进程编码坏              | **仍在**，工具层管不到（模型自己起的第二个进程），**未处理**                                                                                                                   |
| `node_modules/.bin/*.cmd` 解析不了                     | **应已消失**（`PATHEXT`）——真机未复验                                                                                                                                          |
| npm 默认 cache 在 `AppData\Local` → `EPERM`            | **仍在**：那个目录在两种受限模式下都不可写，见「已知口子」                                                                                                                     |
| `Get-NetTCPConnection` 返回空                          | **可能已消失**（补了 `PSModulePath`）——**真机未复验，机制未确证**                                                                                                              |
| `child_process.spawn` / `fork` → `EPERM`               | 上游 rc.7 已修（9.2）——**真机未复验**                                                                                                                                          |
| Python 子进程往工作区子目录写被拒                      | **未复现、机制未确证**：`workspace-write` 下工作区整棵树都带写授权，硬链接与 Everyone 那两条既有边界都解释不了「PowerShell 建得了目录、Python 写不进去」。**不编，留着等真机** |

## 10. 派生运行的额外可写根（用户在打包 EXE 上复现）

- [x] 10.1 根因：子代理与团队成员会把 `out/`、`drafts/` 作为
      `extraWritableRoots` 传入；旧 Windows runner 只有一个 `--workspace`，后端因此抛
      `INVALID_WRITABLE_ROOT`，工具层又把它统一显示成 `sandbox-unavailable`。沙箱文件
      与 PowerShell 都存在，失败发生在派生策略进入 Windows 后端之后。
- [x] 10.2 Red → Green：Windows 后端用重复的 `--writable` 传完整白名单；Topos 新增
      薄 runner。只有工作区根使用常驻 workspace SID；额外目录使用本次运行的独立 SID，
      通过 `AclWriteGrant` 建立可撤销授权。只读派生运行只授权交付目录，不授权整个工作区。
- [x] 10.3 Wire：正式安装优先解析 `@topos/core/assets/windows-acl-runner.mjs`，桌面
      sidecar 打包用例确认该入口、上游 ACL 库、koffi 加载器与目标平台 `.node` 同时存在。
- [ ] 10.4 真 Windows：Windows-only 冒烟经实际 PowerShell 在只读派生策略下写入交付
      目录，并确认不再返回 `sandbox-unavailable`。macOS 只能编译与校验 PE，不能执行
      koffi 的 Windows 二进制；须在目标机或 Windows 发布 job 上取得新鲜输出后勾选。
- [x] 10.5 审查回归：连续两次运行使用不同交付目录，第二次不得继承第一次的授权；runner
      单测同时钉住额外目录必须是可撤销 grant。所有清理动作独立执行，任一清理失败都不
      覆盖载荷退出码，也不阻断其余清理。

## 已知口子

- **Windows 上没有沉浸式标题栏**（2026-08-19 记；用户点名要，本轮明确不做）。
  macOS 那一半已落地并真机验过（`titleBarStyle: Overlay` + `hiddenTitle`，红绿灯安全区，
  release 应用截图确认）。Windows 上 `titleBarStyle` / `hiddenTitle` 在 `tauri-runtime-wry`
  里**只在 `#[cfg(target_os = "macos")]` 下被消费**，所以那两个键在 Windows 上等于没写。
  要做只有 `decorations: false` + **自绘窗控**一条路，而本仓没有自绘窗控。
  **不做的理由是验不了**：没有 Windows 机器实测的自绘窗控，做错了不是"不够沉浸"，
  是**窗口关不掉**——而本轮已经因为二进制格式的事返工过一次 Windows 包。
  `packages/topos-desktop/test/window-chrome.test.ts` 里有一条跳闸用例钉住
  `decorations` 不许为 false；要动这一条，得先把自绘窗控连同它的用例一起补上。
- **拖拽没有端到端验证**。`data-tauri-drag-region` 在、`drag.js` 是无条件注入的内置脚本、
  ACL 已授权（见下条），三条证据链完整，但没有真的用鼠标把窗口拖起来过。
- **`core:default` 不含 `core:window:allow-start-dragging`**（已修，记在这里是因为它无声）。
  标题栏一透明、拖拽区一加，`invoke('plugin:window|start_dragging')` 会被 ACL 直接拒掉，
  **界面上没有任何提示**——表现是"标题栏没了、窗口也拖不动"，而双击最大化反而是好的。
  已补授权并加跳闸用例。同类的 ACL 遗漏都是这个形态：功能静默失效，没有一行日志。
- **`env` 那条接线没有机检**。`buildAgentProcessEnv` 在非 win32 上返回空表，而空表正是接线之前的行为，于是开发机上任何断言都分不出「传了」和「没传」。壳那条有（`topos-host/test/agent-shell-wire.test.ts`，变异验过），环境这条只能等真 Windows。
- **PowerShell 退出码与强杀语义未验证**（第 7.4 条）。
- **改名的连带面可能还没扫干净**：已知修的是代码四处 + 专家配置 + 界面标签（第 4b 节）。
  跨平台重放会话那条（4b.7）没验证。判据是「哪里把工具名当数据用」，不是「哪里出现过
  `Bash` 这个词」。
- **启动器是别人的包，且处于 developer preview**（`0.1.0-rc.7`）：上游明说会有破坏性
  变更。我们对它只有 argv 契约这一层的机检，真行为要靠第 7 节。
- **koffi 是原生依赖**：ABI 漂移的后果是内存损坏而不是编译错误（第 5.12 条）。
- **WMI / CIM 在受限模式下不可用**：`Authenticated Users` 不在受限列表里的直接后果，属于契约不是缺陷，要写进工具描述。
- **首次授权在大工作区上会阻塞数分钟**（eager 传播），每个工作区每台机器一次。
- **`createJobManager` 全仓没有调用者**（只在 `work/index.ts` 转出 + 单测里造）。本 change 把它的 `shell` 改成必填，堵住了「作业悄悄用另一个壳」这条路，但「作业面根本没接上」这件事本身没修——与 `orphanJobsOf` 是同一类欠账。
- **`bash -c` 会读部署方的 `.bashrc`**，已修（`--norc`）。根因：Node 在 macOS 上给子进程的 stdio 管道是 socketpair，bash 的 `isnetconn(0)` 因此恒真。**Linux 上待复验**（Node 在 Linux 用的是 pipe 而不是 socketpair，大概率本来就不漏，但没验过）。
- 无 CI，第 7 节全靠开发者机器；skip 掉的测试等于没有门禁。
- Grep 正则在 Windows（JS `RegExp`）与 Unix（POSIX BRE）之间语义不同，本阶段仅文档化。
- Unix 侧空 PATH 的欠账本 change 不修。
- **工具表（名字与描述）不进会话日志**。「模型可见即已记录」在工具描述这一层从来
  没有落实：系统提示词有 `recordSystemPrompt`、模型名有 `run.model`，工具表**一条
  事件都没有**。第 9.6 节把「怎么调」放进描述，等于往这个未记录的通道里又加了几百
  字节——**这条缺口不是本次引入的，但本次把它变重了**。要还，得加一条记工具表指纹
  （名字 + 描述 + schema）的事件，与 `recordSystemPrompt` 同形。
- **描述里新补的两条已按官方文档核过，第一版曾写错两句**（2026-09-15 记）。
  留档是因为错的那两句差点随 PR 进产线，而它们会**进每一次模型请求**：

  1. 第一版写「cmdlet 的错误默认不中断脚本，整条命令的退出码仍然是 0」。
     **错**。`about_Pwsh` 与 `about_PowerShell_exe` 的 `-Command` 一节都写着
     「The process exit code is determined by status of the last (executed) command
     within the input. The exit code is `0` when `$?` is `$true` or `1` when `$?` is
     `$false`」——单条 `Remove-Item missing` 的退出码是 **1**，而单条正是绝大多数调用
     的形状。真正的「静默成功」窗口只有 `A; B` 里 A 失败而 B 成功这一种。已改成条件式。
  2. 第一版写 `ConvertTo-Json` 深度超限「不报错也不警告」。**在首选的那个壳上错**：
     文档写着「As of PowerShell 7.1, `ConvertTo-Json` emits a warning if the depth of
     the input object exceeds the depth specified」，而 `node/agent-shell.ts` 的解析
     顺序把 pwsh 7 排在 5.1 前面。已改成「5.1 上连警告都没有，7.1 起才会发一条」。

  **教训是可操作的**：这两条都不需要一台真 Windows，Microsoft Learn 上直接查得到。
  「开发机跑不了 PowerShell」是本节其它几条欠账的理由，**不是这一类的理由**——
  凡是公开文档答得出的，写进描述之前就该去对一手资料，而不是从语义推。
  仍然只能等真机的是**行为**那一类（退出码在本仓 runner 下的实际取值、强杀语义、
  编码是否真的变成 UTF-8），见本节「PowerShell 退出码与强杀语义未验证」。

- **残缺入参的连续失败没有刹车**（2026-09-15 记）。`loop/pipeline.ts` 的
  `malformedInput` 归「调用本身不合法」，**刻意不计失败预算**——理由是模型能靠读结果
  自行改对。本次把回话从「请完整重发一遍」改成了「换个更小的调用」，但**如果模型不照
  做**，这一类仍然可以无限重复到「最大轮数」而没有任何一处拦得住。要还，得给这一类
  加一个独立的计数（比如同一个工具连续 N 次残缺入参就升级处置），那会动 `design D3`
  四个分类各自的计费语义，是一次独立裁决。

  **已还（2026-09-28）**：没有动 D3 的分类与计费——`invalid-input` 仍归 `invalid-call`、
  仍不计失败预算。加的是一道与死路刹车并列的独立闸：**连续**
  `DEFAULT_MAX_TRUNCATED_TOOL_STEPS`（3）步模型发出的工具调用**全都**入参残缺，就以
  `TOOL_INPUT_TRUNCATED` 终止运行（`loop/step.ts` 的 `truncatedTooOften`）。实测形态是
  长任务里模型每一步先说同一句"现在写入完整文件："再被截断，看上去像模型退化。

- **npm 在受限模式下装不了东西**：默认 cache 在 `%LOCALAPPDATA%\npm-cache`，
  两种受限模式都不给那棵树写授权，于是 `npm install` 必然 `EPERM`。唯一确定可写的
  两处是**工作区**与 **runner 开的那个私有临时子目录**，而后者的路径在构造环境表时
  还不存在（runner 自己现开的），前者要把 `workspaceRoot` 传进 `buildAgentProcessEnv`
  ——两个宿主都要跟着改。本轮**没做**，如实记着：这条不随 `PATHEXT` 一起消失。
- **超时 / 中止只杀直接子进程**（`process-runner.ts` 文件头第 3 条早已记着）。
  放宽子进程之后这条从「理论局限」变成「常态」：一条挂住的 `npm install`，我们
  SIGKILL 掉壳之后整棵孙进程树照跑，而且**因为它们还攥着 stdio 管道，`close` 事件
  也迟迟不来**，工具调用挂在那儿。根治要 `detached: true` + `kill(-pid)`，代价是
  受限进程从此不在我们的进程组里——**得同时补一条「我们死它也死」的链**（bwrap 有
  `--die-with-parent`、Windows 那个 runner 有 kill-on-close job，Seatbelt 什么都没有），
  否则 Ctrl-C 会留下一串孤儿沙箱进程。本轮**没做**：它是一次独立的、有真实回归风险
  的改动，不该跟在一次环境表修复后面搭车。
- **9.3 那张表里标「真机未复验」的每一行都还是推断**。开发机是 macOS，PowerShell
  的命令发现、受限令牌下的对象创建、`PSModulePath` 与模块自动加载，三件事一件都
  跑不了。第 7 节那四条真机验收因此又多了三个条目。

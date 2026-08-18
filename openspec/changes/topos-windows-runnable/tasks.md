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

按 `rules/llm-as-judge.md`：作者不当自己产物的唯一评委，另派两个全新上下文的评委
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

## 已知口子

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

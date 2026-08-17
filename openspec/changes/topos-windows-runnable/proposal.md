## Why

Windows 上 `@topos/core` 基本不可用，且**不是某一个工具坏了**，是三条互相独立的硬编码把会话掐死：

1. **查找**：`src/tools/search.ts` 的 `POSIX_SEARCH_COMMANDS` 写死 `/usr/bin/find` / `/usr/bin/grep`。这条路径不穿沙箱、不走 `classifyExecution`（`topos-sandbox` D5 故意拆开的），所以它失败只是工具不可用，不杀轮——但 Glob / Grep 对模型确实没了。
2. **壳**：`createBashTool` 缺省 `['/bin/bash','-c']`，作业管理器另有一套 `['/bin/sh','-c']`（`src/work/job.ts:76`）。两处都指向 Windows 上不存在的文件。
3. **沙箱**：`createWindowsAclBackend` 的 TypeScript 侧已冻结，但 `topos-confine.exe` **在仓库里不存在**，没有源码、没有构建步骤、桌面 sidecar 也不传路径。于是 `supports()` 恒假 → `SANDBOX_UNAVAILABLE` → `never-ran` → **终止整轮**。用户看到的原话是「工具 bash 的调用根本没有执行，直接终止了」。

即便有人在这台机器上把沙箱配好了，第 1、2 条仍然废：CLI（`commands/runtime.ts:364`）与桌面宿主（`topos-host/src/run-driver.ts:179`）装配 `createAgent` 时**从不传** `shell` / `env` / `searchCommands`，尽管 `composition/tools.ts:87-90` 一直留着这三个口子。

本 change 的验收标准是**开箱即用**：在一台只装了 Topos 的干净 Windows 上，不要求用户预先安装 Git for Windows、WSL、MSYS2 或任何别的东西，Glob / Grep / Bash 三个工具都能跑，且默认沙箱模式真的限制工作区外写入。

这条标准把上游方案的一条非目标推翻了：只探测用户已装的 Git Bash 意味着干净机器上第一次调 Bash 得到 `launch-failed` → `never-ran` → 整轮终止——那只是把「沙箱不可用杀轮」换成了「没装 Git 杀轮」，用户看到的现象一模一样。

## What Changes

- **查找改走 `WorkspaceFs`**：新增 `SearchEngine` 与 `createWorkspaceSearchEngine(fs)`，Windows 默认用它；Unix 维持 `POSIX_SEARCH_COMMANDS`；显式 `searchCommands` 在任何平台优先。查找仍**不穿沙箱**。
- **捆绑 busybox-w32**：桌面安装包与 CLI 的 win32 平台包各带一份 `busybox.exe`，Bash 工具的 argv 前缀在 Windows 上是 `[<busybox.exe>, 'sh', '-c']`。语义降为 POSIX sh，理由与代价见 design D-W1。
- **壳解析集中到一处**：`resolveAgentShell` 纯函数（`TOPOS_SHELL` → 捆绑 busybox → 平台缺省），Bash 与作业管理器吃同一份结果，删掉 `job.ts` 的第二套缺省。
- **受限进程环境白名单**：`buildAgentProcessEnv` 构造 Windows 下的最小可用环境（`SystemRoot` / `SystemDrive` / `TEMP` / `TMP` / `PATH` / 路径类用户目录键），按键名正则剔除凭证。仍不合并宿主 `process.env`（`topos-sandbox` D10 不动）。
- **`packages/topos-confine`**：按已冻结的 argv / notice / 退出码 125 契约实现 Rust 启动器，**并负责工作区 ACE 的加与撤**（design D-W2）。
- **装配接线**：CLI 与 host 的 `createAgent` 调用传入 `shell` 与 `env`；桌面 sidecar 环境写入 `TOPOS_WINDOWS_CONFINE_EXE` 与 busybox 路径。
- **诊断修正**：`doctor` 探针载荷平台化（win32 不再用 `/bin/true`）；`sandboxRemedyOf` 不再把 Glob / Grep 误绑到启动器；沙箱不可用时**在会话开始前**就降级（不装 Bash 工具）而不是等第一次调用杀轮。

## Capabilities

### Modified Capabilities

- `topos-sandbox`：补上 Windows 后端缺失的原生启动器，并新增 ACE 生命周期约定。**不改**已冻结的 argv 形状、良性行、退出码闸门与 `partial` 报告。
- `topos-core-foundation`：查找工具新增引擎接缝；`node/` 下新增壳与环境两个纯函数。

## Impact

- 新增：`packages/topos-core/src/tools/search-fs.ts`、`src/node/agent-shell.ts`、`src/node/agent-env.ts`、`packages/topos-confine/`。
- 修改：`src/tools/search.ts`、`src/tools/registry.ts`、`src/composition/tools.ts`、`src/work/job.ts`、CLI 的 `config.ts` / `runtime.ts` / `doctor.ts`、`topos-host` 的 `run-driver.ts` / `sandbox-remedy.ts`、桌面的 `build-sidecar.mjs` 与 `src-tauri/src/lib.rs`。
- 分发：安装包与 win32 npm 平台包体积各增约 1MB（busybox）+ 启动器；随附 GPLv2 许可证文本与源码书面要约。

## Non-goals

- 不追求三平台沙箱能力对齐（`topos-sandbox` D9：Windows 管不住读取全盘、出站网络、硬链接与 Everyone 既有授权）。
- 不捆绑 Git、Node 之外的用户工具链。**开箱即用的边界是「运行时自己不缺东西」，不是「用户的项目命令都能跑」**——`git status` 在没装 git 的机器上仍然失败，但那是一条工具内的失败，不再是杀整轮。
- 不默认、不在桌面 UI 提供 `danger-full-access`。
- 不把 Glob / Grep 改走沙箱。
- 不实现 Linux 的 `topos-landlock`（Linux 有 bwrap 作第一候选）。
- 不把 Unix 的查找也切到 `WorkspaceFs`（语义对齐是独立回归，不是让 Windows 能用的前置）。
- 不引入网络管控 / 资源配额（独立接缝）。

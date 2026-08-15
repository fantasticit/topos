## Why

安全是 Topos 的硬需求，且**沙箱必须是地基而不是补丁**：接缝定晚了，所有工具都会直接引用文件系统与子进程 API，回头改是全面重写。因此它排在模型循环与工具之前。

现状的隔离靠「工作区落在临时目录，因而读不到仓库配置」（`apps/backend/src/documents/agent/workspace.ts` 的注释原文：「隔离不靠白名单而靠位置成立」）。这是**位置隔离，不是能力隔离**——agent 完全可以 `cd` 到仓库目录做任何事。同时 `sandbox-bash.ts` 用 `bash -lc` 启动登录 shell，宿主机 profile 中的 `export` 会覆盖注入的环境变量，与「凭证只经子进程 env 传递」的约定直接冲突。

用系统自带的虚拟化/隔离机制先做出最小可用沙箱，比引入容器更快落地，且是容器方案的正确底座。

## What Changes

- 新增能力接缝 `sandbox`（Definition / Provider / Consumer 三角色齐备）。
- 三个平台后端：Linux `bubblewrap` + Landlock、macOS Seatbelt（`sandbox-exec`）、Windows ACL 受限令牌。
- 文件效果模式词汇表：`read-only` / `workspace-write` / `danger-full-access`；**网络与进程可见性是独立接缝，不并入该词汇表**。
- 执行完整性作为**被报告的事实**：`full` / `partial`，调用方据此决定是否接受。
- 包装式接口 `confine(argv, policy) -> ConfinedArgv`：返回替换后的命令行由调用方自行启动，而非代为执行。
- 两类正交的 stderr 分类器：命令被拒绝（沙箱正常工作）与运行器启动失败（命令根本没执行）。
- fail-closed：无可用后端抛出明确错误，**静默的不受限透传永远非法**。
- 功能探针与探测结果缓存，用于在多后端链中仲裁。

## Capabilities

### New Capabilities

- `topos-sandbox`: 进程级文件效果限制接缝，含三平台后端、执行完整性报告与失败归因。

### Modified Capabilities

- （无）本 change 不修改 `apps/backend` 既有行为。

## Impact

- 新增：`packages/topos-core/src/exec/`（接缝、三后端、探针、分类器）。
- 可能新增：Linux 的 Landlock 启动器（原生小程序）与 Windows 受限令牌的原生扩展——两者都以**可缺失**方式设计，缺失时该平台报告降级而非崩溃。
- 非影响：前端、后端既有 agent 链路。

## Non-goals

- 不做容器与 microVM 后端（它们是同层接缝的兄弟实现，不是本接缝的 provider）。
- 不做网络管控（独立接缝，后续 change）。
- 不试图通过解析 shell 命令文本判定危险性——见 design 的论证。
- 不做远程执行。

# 任务：只读运行的写入边界

规模估计：core 约 150 行改动 + 用例，两个组合根各约 40 行，验收用例约 250 行；
一个实现代理、一个 worktree、一个 PR。裁决点（design §六）未定之前按推荐项实现。

## 0. 诊断（本 change 已完成）

- [x] 0.1 桌面宿主真实主运行 + seatbelt 实验：交互只读 shell 写工作区 / 主目录成功；无人值守
      只读 `artifact_publish` / `artifact_draft` 失败（design §1.1）
- [x] 0.2 命令行真实主运行实验：只读 shell 写进真实主目录；工作区不在主目录时
      `artifact_publish` 失败（design §1.2）
- [x] 0.3 Windows：代码路径 + 按 win32 那一份构造策略注入真实工具，`path-outside-workspace`
      （design §1.3）
- [x] 0.4 追溯既有裁决：`f5045552d`（主目录只为可写档论证过）、`1789381ef` 第 4 条（派生运行
      已按档位修、主运行未跟上）、`topos-automation` 3.1

## 1. core：额外可写根按档位选

- [x] 1.1 Red：`test/exec/writable-roots-by-mode.test.ts`——模式来自批准 / 预批准 / 会话 / 部署四档时，
      只读取 `readOnly`、可写取 `workspaceWrite`；与旧三格同时给构造期抛（Red：11 条全红）
- [x] 1.2 Green：`WritableRootsByMode` 定义在 `exec/policy.ts`，`ResolveSandboxPolicyInput` /
      `ToolSuiteConfig`（`AgentConfig` 继承）加 `extraWritableRootsByMode`，`pickMode` 之后选档；
      `readOnly` 同时进 `workspaceConstrainedWritableRoots`，身份取 `workspaceRootIdentity`
- [x] 1.3 `node/writable-roots.ts`：改名 `ensureWritableRootsByMode`（不留转发）；新增
      `writableRootsByModeFor` 与两个组合根共用的 `ensureRunWritableRoots`，经 `@topos/core/deploy` 导出
- [x] 1.4 `test/composition/main-run-writable-roots.test.ts`：从 `createToolSuite` 出发，四个后端替身层
      授权表（主目录包含工作区）；可写档负控制（Landlock 那格主目录本来就不授权，见 design §6.2）
- [x] 1.5 同文件 seatbelt 真内核：只读主运行配置下 shell 写工作区、写主目录被拒且盘上无文件，写落点成功
- [x] 1.6 `sandbox.ts` / `policy.ts` / `writable-roots.ts` 里「只读也带主目录」的叙述改掉
- [x] 1.7（裁决 7）只读档越界回执改指可写模式（`WRITE_REMEDY_BY_MODE`，`boundary-follows-mode.test.ts`
      守「这一档给的是哪一句」）；`41-mode.md` 一句按代码事实改

## 2. 桌面宿主（Wire）

- [x] 2.1 `run-wiring.ts` 用 `ensureRunWritableRoots`：有派生运行 owner，或（声明了落点且本轮只读）才建；
      本轮模式取 `submit.preapproval?.approvedMode ?? submit.sandboxMode`；`derived-writable-roots.ts` 删除
- [x] 2.2 `run-driver.ts` `runtimeAccessOf`：去掉 `extraWritableRoots`，改交 `extraWritableRootsByMode`
      （第四个参数，必填）；`boundary.ts` 注释跟随
- [x] 2.3 派生运行（`plugin-subagent/child.ts`、`plugin-team/member.ts`）选档逻辑保持现状；但二者经
      `...base` 会继承主运行新带的 `extraWritableRootsByMode`，与自己那三格同时在场即被 core 构造期
      拒绝（全量验收实测 9 条子代理 / 成员用例因此红）。两处显式置 `extraWritableRootsByMode: undefined`，
      各加一条回归用例；去掉这两行时这两条与那 9 条验收全红

## 3. 命令行（Wire）

- [x] 3.1 `runtime-capabilities.ts` 用同一个 `ensureRunWritableRoots`，模式取 `options.sandboxMode`
- [x] 3.2 `runtime-run-body.ts`：去掉 `extraWritableRoots: defaultWritableRootsFor(…)`，改交
      `extraWritableRootsByMode`
- [x] 3.3 `connect.ts`：注入的主目录同时交给进程上下文（design §6.2）

## 4. 验收（`@topos/plugin-acceptance`）

- [x] 4.1 / 4.2 `test/host/readonly-main-run-boundary.test.ts`：桌面交互只读、桌面无人值守只读；工作区
      建在主目录之外。修前 Red：交互 `publish` / `draft` 失败且 shell 写主目录成功；无人值守
      `publish` / `draft` 失败
- [x] 4.3 `test/cli/readonly-main-run-boundary.test.ts`：命令行只读，主目录注入为独立临时目录。修前 Red：
      `publish` / `draft` 失败、shell 写主目录成功
- [x] 4.4 既有用例核对：`automation-preapproval-wire.test.ts` 那条改为断言「主目录在可写档、不在只读档」，
      两处 `runtimeAccessOf` 调用补第四个参数；`artifact-derived-roots-wire.test.ts` 两份「只有 landing
      owner 时不创建」在可写档下照旧成立；`default-writable-roots.test.ts` 跟随改名并加做法 B 的四格
- [x] 4.5 变异检验（每条改坏 → 跑 core 4 份 + 验收 3 份 → 逐字节还原，`git status` 干净）：

| 改坏哪里                                                       | 红了几条                                                                                                                                                                                                           |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `resolveSandboxPolicy` 只读也取 `workspaceWrite`               | 11：core 9（三个来源的选档、两条空表 / 无身份、seatbelt / bwrap / Windows 替身、seatbelt 真内核）+ 验收 2（桌面交互、命令行）。预批准那格与无人值守验收不红——收窄照旧摘掉主目录；Landlock 替身不红——见 design §6.2 |
| 组合根主运行交 `readOnly: []`（桌面 + 命令行）                 | 3：验收三条全红                                                                                                                                                                                                    |
| 只改桌面、命令行回到旧的 `extraWritableRoots: [homedir]`       | 1：命令行验收                                                                                                                                                                                                      |
| `narrowPolicyForUnattended` 全收                               | 6：core 5（既有 3 条 + 预批准两格）+ 桌面无人值守验收 1                                                                                                                                                            |
| 主运行只读档不带 `workspaceRootIdentity`                       | 4：core 1 + 验收三条                                                                                                                                                                                               |
| （追加）落点只在有派生运行 owner 时建（去掉做法 B 的只读条件） | 5：core 2 + 验收三条                                                                                                                                                                                               |
| （追加）越界回执不分档、一律指完全访问                         | 1：`boundary-follows-mode.test.ts` 只读那格                                                                                                                                                                        |

- [ ] 4.6 合并顺序：`fix/core-followups` 的 `artifact-read-only-publish-wire.test.ts` 有一条 `it.fails`
      （无人值守只读主运行 `artifact_publish` 失败），本 change 合入后它会翻红。**后合入的那条分支负责把 `it.fails` 改为 `it`**（仓库无 CI，翻红只在本地钩子里出现）

## 5. 提示词核对

- [x] 5.1 三句复核：`41-mode.md` 「shell……写不进去」、`62-artifacts.md`「不受只读运行的写入限制」、
      `58-automation.md`「缺省只读模式下可写入的只有产物」在主运行验收里已是事实，不改文本；
      `41-mode.md`「写入类工具会被拒」按裁决 7 改一句

## 6. 需要真机

- [ ] 6.1 Linux（bwrap）：`bwrap-kernel.test.ts` 同条件下跑 1.4 的真内核版；全新工作区里第一次只读运行
      不 `die()`
- [ ] 6.2 Linux（Landlock）：同上；ABI < 3 的 `truncate` 已知 `partial`，不在本 change
- [ ] 6.3 Windows（ACL）：`windows-sandbox-live.test.ts` 同条件下验只读主运行 `artifact_publish` 成功、
      PowerShell 写工作区被拒

## 已知口子

- 只读档没有临时区与缓存目录，依赖它们的「只读检查」（`go test`、`cargo check`、首次 `npx`）
  修后在 macOS / Linux 交互只读下也会失败，与 Windows / 无人值守今天一致（design §四、§六-1）
- 命令行非交互 `run` 在可写档下仍带主目录、不按无人值守收窄（design §六-4）
- 交互只读下 `Write` 走审批而非直接拒——`41-mode.md` 已按事实改述，行为未改（design §七-1）
- 后续：自动化「只读」档的界面说明只承诺派生运行的成果进成果目录，任务本身那一半现在也成立，
  是否补进正文是一次界面文字改动，另行处理（`automation-draft.ts` 注释记着）
- 后续：命令行非交互 `run` 是否按无人值守收窄（裁决 6）另起评估

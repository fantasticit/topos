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

- [ ] 1.1 Red：`exec/policy.test.ts`——给 `extraWritableRootsByMode`，模式分别来自批准 / 预批准 /
      会话 / 部署四档时，只读取 `readOnly`、可写取 `workspaceWrite`；同时给两种来源构造期抛
- [ ] 1.2 Green：`ResolveSandboxPolicyInput` / `ToolSuiteConfig` / `AgentConfig` 加
      `extraWritableRootsByMode`（复用 `DerivedWritableRootsByMode` 类型），在 `pickMode` 之后选；
      `readOnly` 同时进 `workspaceConstrainedWritableRoots`，身份取 `workspaceRootIdentity`
- [ ] 1.3 `node/writable-roots.ts`：`ensureDerivedWritableRootsByMode` 改名
      `ensureWritableRootsByMode`；新增「无落点时」的 `writableRootsByModeFor(input)`
      （`{ readOnly: [], workspaceWrite: defaultWritableRootsFor(input) }`），经 `@topos/core/deploy` 导出
- [ ] 1.4 Red → Green：5.1 的每后端替身层用例（seatbelt / bwrap / Landlock / Windows ACL），
      主目录取一个包含工作区的路径
- [ ] 1.5 seatbelt 真内核用例（本机）：只读主运行配置下 shell 写工作区、写主目录被拒且盘上无文件，
      写落点成功
- [ ] 1.6 更新 `sandbox.ts` `narrowPolicyForUnattended` 与 `writable-roots.ts` 文件头里关于
      「只读也带主目录」的叙述

## 2. 桌面宿主（Wire）

- [ ] 2.1 `run-wiring.ts`：落点物化条件改为「有派生运行 owner，或（声明了落点且本轮只读）」
      （design §3.4 B）；本轮模式取 `submit.preapproval?.approvedMode ?? submit.sandboxMode`
- [ ] 2.2 `run-driver.ts` `runtimeAccessOf`：去掉 `extraWritableRoots`，改交
      `extraWritableRootsByMode`；注释里「整个用户主目录进可写集合」改成只说可写档
- [ ] 2.3 派生运行（`plugin-subagent/child.ts`、`plugin-team/member.ts`）保持现状——它们已经按
      各自模式选档；仅核对改名后的类型引用

## 3. 命令行（Wire）

- [ ] 3.1 `runtime-capabilities.ts` 的 `derivedWritableRootsOf` 与宿主同一条物化条件
- [ ] 3.2 `runtime-run-body.ts`：去掉 `extraWritableRoots: defaultWritableRootsFor(…)`，改交
      `extraWritableRootsByMode`

## 4. 验收（`@topos/plugin-acceptance`）

- [ ] 4.1 桌面宿主交互只读：`artifact_publish` / `artifact_draft` 成功落盘；`Bash` 写工作区、写主目录
      `isError` 且盘上无文件。**工作区建在主目录之外**
- [ ] 4.2 桌面宿主无人值守只读（`preapproval`）：同上
- [ ] 4.3 命令行 `TOPOS_SANDBOX_MODE=read-only`：同上
- [ ] 4.4 既有用例逐条核对：`automation-preapproval-wire.test.ts`「宿主确实把主目录当额外可写根
      传了进去」改为在可写档下断言；`artifact-derived-roots-wire.test.ts` 两份「只有 landing owner
      时不创建」在可写档下保持；`default-writable-roots.test.ts` 跟随改名
- [ ] 4.5 变异检验：design §5.3 五条，逐条记录红了几条并逐字节还原

## 5. 提示词核对

- [ ] 5.1 修完后在真实主运行里复核 `41-mode.md` / `58-automation.md` / `62-artifacts.md` 三句与
      事实一致（预期不改文本）；`topos-prompt-hygiene-and-web-access` 的
      `test/composition/prompt-audits.test.ts` 等跳闸用例照跑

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
- 交互只读下 `Write` 走审批而非直接拒，与 `41-mode.md` 措辞不完全一致（design §七-1）

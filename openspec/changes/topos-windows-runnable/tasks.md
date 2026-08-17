## 1. 查找引擎（不依赖启动器，可先交付）

- [ ] 1.1 Red：`createWorkspaceSearchEngine` 的 Glob 对 `src/a.ts` + `lib/b.ts` 与模式 `*.ts` 必须两条都命中（`find -path` 的 `*` 跨分隔符）
- [ ] 1.2 Red：Grep 输出 `相对路径:行号:内容`；含 NUL 的文件不出现在命中里；无匹配时 `exitCode` 为 1 且工具仍 `ok: true`
- [ ] 1.3 Green：实现 `src/tools/search-fs.ts`（只消费 `WorkspaceFs.listFiles` / `readBytes`，**不 import `node:fs`**）
- [ ] 1.4 Red：`SearchToolOptions` 同时给 `commands` 与 `engine` 时 `commands` 优先
- [ ] 1.5 Green：`search.ts` 接收 `engine`；`registry.ts` 加 `searchEngine`
- [ ] 1.6 Red：组合根传入 `platform: 'win32'` 且未给 `searchCommands` 时，Glob **不**调用 `searchRunner`（变异：假 runner 记录 argv，断言未被调用）
- [ ] 1.7 Green：`composition/tools.ts` 按平台注入引擎；平台由参数注入，单测不读真实 `process.platform`
- [ ] 1.8 Red：越界 path 仍返回 `path-outside-workspace`；超时返回 `search-failed` 而非「无匹配」

## 2. 壳解析（D-W1）

- [ ] 2.1 Red：`resolveAgentShell` 中 `TOPOS_SHELL` 优先于捆绑 busybox；相对路径与空串视为未配置
- [ ] 2.2 Red：`platform === 'win32'` 且给出 busybox 路径时返回 `[<exe>, 'sh', '-c']`
- [ ] 2.3 Red：非 win32 返回 `['/bin/bash','-c']`；解析不成功时 `found: false`，构造期**不抛**
- [ ] 2.4 Green：实现 `src/node/agent-shell.ts`（纯函数，`env` 由调用方传入）
- [ ] 2.5 Red：登录标志（`-l` / `--login` / `-lc`）仍由 Bash 构造期拒绝——本函数不得绕开它
- [ ] 2.6 Green：`work/job.ts` 删掉 `['/bin/sh','-c']` 第二套缺省，改吃同一份解析结果
- [ ] 2.7 Wire：CLI `runtime.ts` 与 host `run-driver.ts` 的 `createAgent` 传入 `shell`；变异：删掉该项，Windows 装配测试必须红
- [ ] 2.8 `TOPOS_SHELL` 记入 CLI `ENV_KEYS`（`commands/config.ts`）与 README

## 3. 进程环境（D-W4）

- [ ] 3.1 Red：Windows 表含 `System32`、含 busybox 目录；不含 `TOPOS_MODEL_API_KEY`；宿主表里有 `API_TOKEN` 也不拷
- [ ] 3.2 Red：`USERPROFILE` / `APPDATA` **要**拷（与上游方案相反，理由见 D-W4）
- [ ] 3.3 Red：宿主 PATH 里不存在 `git.exe` 的目录不得进白名单（探测式，不是继承）
- [ ] 3.4 Green：实现 `src/node/agent-env.ts`；非 win32 返回空表
- [ ] 3.5 Wire：CLI 与 host 的 `createAgent` 传入 `env`；变异：删掉该项，Windows 装配测试必须红

## 4. busybox 捆绑（D-W1 的落地）

- [ ] 4.1 桌面：`scripts/build-sidecar.mjs` 铺 `busybox.exe`；`src-tauri/src/lib.rs` 把绝对路径写进 sidecar 环境
- [ ] 4.2 CLI：`optionalDependencies` 平台包（`@topos/busybox-win32-x64`），darwin/linux 产物不夹带
- [ ] 4.3 许可证：GPLv2 全文 + 源码书面要约进安装包与 npm 包，进发布检查单
- [ ] 4.4 Red：打包测试断言资源里存在该 exe 且 sidecar 环境里有对应变量

## 5. `packages/topos-confine`（D-W2）

- [ ] 5.1 Spike：真 Windows、**未提权**用户上验证 `CreateRestrictedToken` + `CreateProcessAsUser` 能起载荷，且工作区外写入被拒
- [ ] 5.2 Spike 失败时的回退：低完整性 + Job Object + 工作区 ACL，**argv / 良性行 / 125 契约一字不改**
- [ ] 5.3 Green：Rust bin，按 `windows-acl.ts` 的 argv 契约解析；路径含 `"` 或控制字符直接 125 拒绝，不尝试转义
- [ ] 5.4 Green：ACE 加在 spawn 前、撤在载荷退出后；撤销失败按启动器失败处理
- [ ] 5.5 Green：启动时清理属于 Topos 且无活跃持有者的残留 ACE
- [ ] 5.6 Red：`notice.txt` 与 `windows-acl.ts` 的 `informationalLines[0]` **逐字节相等**（机检，不许人工照抄）
- [ ] 5.7 Spike 结论写进启动器源文件头
- [ ] 5.8 部署：桌面 sidecar 环境写 `TOPOS_WINDOWS_CONFINE_EXE`；CLI 走 win32 平台包

## 6. 诊断与降级（D-W5）

- [ ] 6.1 `doctor` 的 `collectSandboxFacts` 探针载荷平台化：win32 用 `['C:\\Windows\\System32\\cmd.exe','/c','exit','0']`，其它平台维持 `/bin/true`
- [ ] 6.2 Red：`sandboxRemedyOf('win32')` 不再声称 Glob / Grep 需要启动器
- [ ] 6.3 Red：沙箱探测不可用时工具表里**没有** Bash，且 Read / Glob / Grep 仍在
- [ ] 6.4 桌面 UI 在该情形下显式说明；`topos-app/src/notice-fields.ts` 与 remedy 一致（测行为不测文案）

## 7. 真机验收（允许 skip，但要如实记）

- [ ] 7.1 只读策略下向工作区外写文件失败，stderr 命中本后端方言之一
- [ ] 7.2 载荷退出后工作区目录 DACL 上没有残留的 Topos ACE
- [ ] 7.3 干净 Windows（未装 Git / WSL / MSYS2）上 Glob / Grep / Bash 三个工具都能跑

## 已知口子

- 无 CI，第 7 节全靠开发者机器；skip 掉的测试等于没有门禁。
- ash 不是 bash：`[[ ]]`、数组、`<<<`、`<()` 不可用，只靠系统提示告知，无机检。
- Grep 正则在 Windows（JS `RegExp`）与 Unix（POSIX BRE）之间语义不同，本阶段仅文档化。
- Unix 侧空 PATH 的欠账本 change 不修。

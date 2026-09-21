# 修复与验证记录

## 两项 P2 续作 · 2026-09-21

修复提交 `7b705380`，S2/V2 初稿在其父提交 `9e4fc275` 独立归档；本次已同步主分支 `0dc836b2`。

- UI 在程序路径或模型编辑时清空本地观测；保存后仍为空，重新检查后才恢复新结果。
- recordExternalCheck 强制接收受检档案，使用原配置写入事务比较 id/provider/command/model/effort，拒收过期或已删除档案的结果。runtime.check 保留开始时的同一快照，RPC 不再按 id 二次写回。
- 真实 RPC 受控交错：旧程序检查挂起 → 修改配置 → 新检查成功 → 旧失败返回并被拒绝。断言新检查记录未被覆盖或清空。测试不使用固定 sleep。
- 正常写回、五种执行配置变更或删除、只改名称/启停均有覆盖。

变基后新鲜验证：插件 check-record/config 共 19 条、宿主 external-check-race/external-check-record/external-agent-rpc 共 8 条、界面 external-check-status/external-agent 共 14 条全部通过。插件构建以及插件、宿主、界面的 typecheck 通过。改动文件 ESLint、Prettier、占位检查和 diff 空白检查通过。

两次手工变异分别去掉模型变化失效、去掉受检配置比较，各杀死 1 条行为用例；最终按保存的字节还原并核对 SHA-256。独立 reviewer 检查最终调用链，无 must-fix，另亲自运行 24 条定向测试通过。

Edge/Playwright 使用既有真实组件画廊验证亮色 1000px 与暗色 380px：旧时间存在 → 编辑即消失 → 保存后不恢复 → 重新检查后出现。无页面异常，减少动态效果使用既有静态状态。

![S2 亮色实现验收](assets/check-invalidation-implemented-light.png)
![S2 暗色窄窗实现验收](assets/check-invalidation-implemented-dark.png)

以下保留本 PR 前序阶段的历史验证，不作为本次续作的新鲜运行记录。

日期：2026-09-18；最初基线 `d19942ed`，最终同步到 `b06e04fb`（含 Antigravity）。变基后的 UI 初稿提交为 `68616993`，界面实现其后开始。

## 最终行为

- 四家 CLI 失败均保留有界 stderr 尾部。结构化/解析错误仍保留，EPIPE 不再遮住启动原因。成功时 stderr 警告不改变终态。
- Claude/Gemini/Antigravity 检查与执行共用参数构造；配置页覆盖恢复和已配置参数，真实执行前覆盖本轮实际参数。Codex 沿用真实协议握手，初始化失败不再混入认证未知。
- 桌面和 CLI 宿主均装配 createExternalAdapters。手工 @、独立会话、工具委派和团队执行均经过同一入口；检查期间取消能停止子进程。
- 所有 failed 结果在公共结算层都有原因，供任务、对话和历史回放消费。
- @ 候选及独立会话对明确不兼容/未安装/未登录状态禁用并显示原因；未知认证与未检查仍可尝试。升级后重新检查解除 UI 禁用；后端不缓存旧程序能力。
- 修正档案解析丢失 effort，并在执行相关配置变化时清除旧检查、使新委派使用新快照。

## 变基前完整行为验证（d19942ed 基线）

| 范围         | 命令（在对应包目录）                                                                                                                                                                                                                                                                                                                    | 结果                 |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| 插件定向     | `pnpm exec vitest run test/providers test/check.test.ts test/check-codex.test.ts test/check-record.test.ts test/adapters.test.ts test/compatibility.test.ts test/task-execution.test.ts test/task-manager.test.ts test/conversation.test.ts test/node/supervisor.test.ts test/node/windows-entry.test.ts --maxWorkers=2 --minWorkers=2` | 21 文件 / 133 条通过 |
| 宿主         | `pnpm exec vitest run test/external-startup-failure.test.ts test/external-conversation.test.ts test/external-agent.test.ts test/external-check-record.test.ts test/external-presentation.test.ts test/member-task-result.test.ts test/member-task-cancel.test.ts test/agent-delegate.test.ts --maxWorkers=2 --minWorkers=2`             | 8 文件 / 41 条通过   |
| 前端         | `pnpm exec vitest run test/features/external-agent test/features/conversation/ui/composer test/integration/external-engine-workflow.test.tsx --maxWorkers=2 --minWorkers=2`                                                                                                                                                             | 34 文件 / 195 条通过 |
| CLI          | `pnpm exec vitest run test/commands/external-agent.test.ts`                                                                                                                                                                                                                                                                             | 2 条通过             |
| 推送范围映射 | `pnpm exec vitest run affected-tests.test.ts --maxWorkers=1 --minWorkers=1`（tools）                                                                                                                                                                                                                                                    | 111 条通过           |

真实进程冒烟位于 host 的 external-startup-failure.test.ts：通过受管 Node 子进程模拟三家 CLI 启动退出，走真实 host.submit、工作项、存储、公开事件与 replayHistoryInto；另外验证旧版缺参数时真实任务程序不会启动。没有接外部模型服务或消耗模型额度。

本机已安装 Claude/Gemini 的 --help 经生产 checkExecutionCompatibility + createNodeProcessSupervisor 检查均可用。Codex 由协议注入及真实启动退出回归覆盖，不宣称已跑过真实远程模型任务或所有历史版本。

## 构建和静态检查

- plugin-external-agent、host、cli、app 四包 typecheck 通过。
- plugin-external-agent 构建、宿主依赖构建、app TypeScript + Vite 生产构建通过。Vite 保留既有大 chunk 提示。
- 本次全部 TS/TSX/MJS 改动（含新文件）通过 ESLint、Prettier 与占位内容检查。
- `git diff --check d19942ed` 通过。独立 reviewer 指出的绘图脚本尾部空白已清理。

## 整包测试的基线失败

插件整包 `pnpm exec vitest run`：63 文件，301 通过、5 失败、1 原有跳过。5 个失败全部位于 test/node/cli-paths.test.ts；它给 HOME/POSIX 路径并期待 /usr/local/bin、/opt/homebrew/bin，而生产代码在 Windows 使用 USERPROFILE、反斜线与 Windows 的 fnm 安装布局。

`git diff d19942ed -- packages/topos-plugin-external-agent/src/node/cli-paths.ts packages/topos-plugin-external-agent/test/node/cli-paths.test.ts` 为空；该实现仅依赖 node:path、node:fs/promises，没有依赖本次改动。记录该平台基线，不重跑 WSL，也不修改用例让它虚假通过。整包执行后新增的一条 effort 会话用例已包含在最终定向回归中。

## 手工变异

每次先保存源码字节与 SHA-256，变异后运行真实用例，再在 finally 中逐字节恢复并核对 SHA-256。

| 变异                          | 被杀死的用例 |
| ----------------------------- | ------------ |
| 丢掉 failureDetail 的诊断尾部 | 6 红         |
| Claude 绕过启动能力预检       | 1 红         |
| 所有候选都返回可用            | 2 红         |
| 会话匹配忽略 effort           | 1 红         |

## 界面对照

使用真实 AppComposer、RecipientOptions 和生产主题，在 Edge/Playwright 中验证亮暗 × 1000/380 像素四种组合，启用 reduced-motion。四种组合均验证禁用 DOM 语义、Enter 不插入禁用项、继续方向键可选择 Codex，无 pageerror。

保持原组件的品牌图标、菜单位置与摘要列；禁用文本由 antd 当前主题负责，未引入颜色或 CSS 字面量。初稿中的语义色示意在实际实现中沿用现有摘要色，不额外增加色彩。

![亮色桌面实现验收](assets/implemented-light-1000.png)
![暗色窄窗实现验收](assets/implemented-dark-380.png)

其余：[亮色窄窗](assets/implemented-light-380.png)、[暗色桌面](assets/implemented-dark-1000.png)。这些是实现验收截图，不替代此前的 S1/V1 设计初稿。

## 同步 Antigravity 后的最终验证

主分支在本次修复期间合入第四家 Antigravity（b06e04fb）。解决两组合根的装配冲突并保留新接入；Antigravity 同样复现 EPIPE 覆盖 stderr，增加红色用例后接入 failureDetail。其能力检查复用实际参数构造，受限权限仍在任何检查/任务子进程启动前拒绝。

- 插件同上定向命令（test/providers 自动包含 Antigravity）：24 文件 / 169 条通过。
- 宿主 external-startup-failure、external-conversation、external-antigravity、member-task-result、member-task-cancel、external-agent：6 文件 / 22 条通过，包含四家真实子进程错误与旧版启动拦截。
- 前端 external-agent、use-external-recipients、availability、composer-recipient、recipient-options、external-engine-workflow：6 文件 / 21 条通过。
- CLI external-agent、external-antigravity：2 文件 / 3 条通过。新增的主分支 Antigravity 模拟进程补上 --help 协议，不改变原有恢复会话断言。
- 四包类型检查、插件构建和 app 生产构建重新通过；当前本机 agy 1.2.3 与 Claude/Gemini 通过生产能力检查。
- 四项变异重新执行，分别 8 / 1 / 2 / 1 红，源码 SHA-256 逐字节恢复一致。
- 第二位全新上下文 reviewer 独立审查 b06e04fb..415c15ae，无功能性阻断；其亲自执行的插件 36 条测试通过。

原诊断快照保留三家时的调查事实；本节说明新增第四家的覆盖，不把旧测试结果冒充新基线结果。

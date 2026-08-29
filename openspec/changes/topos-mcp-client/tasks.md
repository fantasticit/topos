# 实施清单

- [x] core：配置口袋、协议 1.18、JSON Schema、附件、错误分类、`run.tools`、专家模式展开
- [x] plugin-mcp：配置校验、脱敏、三态补丁、导入、命名、结果转换、连接池、elicitation
- [x] host：能力装配、RPC、审批边界、运行生命周期
- [x] CLI：能力装配与 `topos mcp` 命令组
- [x] app：MCP 插件管理页、凭据输入、连接测试、工具列表、导入、URL elicitation
- [x] app 交互复核：信任风险、状态失效、错误焦点、防重入、结构化秘密、长列表与窄窗适配
- [x] app 信息架构修订：MCP 迁入插件页独立页签，移除设置入口，主要流程改为页内分层导航
- [x] app 可用性修复：统一下划线 ID 校验、保留显示名编辑、完整工具定义查看、测试成功后启用
- [x] 运行中审批：展示脱敏访问地址、隐藏内部边界标识，并支持按连接摘要失效的工作区持续授权
- [x] 测试：SDK 本地服务器、隔离/审批/共享连接/快照/Blob、Host RPC 与 CLI 同源配置
- [x] 手工变异检验
- [x] 根级 typecheck、lint、verify、check:no-placeholder
- [x] 受影响包定向测试与桌面 sidecar 生产铺包验证
- [ ] 根级 test：已执行，但被既有 Windows 平台基线失败阻塞（POSIX 命令/路径、Unix
      权限位、符号链接权限及高并发超时）；对应基线文件与 `origin/main` 一致

## 变异检验记录

- 名称冲突：移除既有工具名占用检查，`runtime.test.ts` 红 1 条，已恢复。
- 审批边界：对调 `ask` / `trusted` 判定，`boundary.test.ts` 红 2 条，已恢复。
- 秘密脱敏：把秘密字面量塞回摘要，`redact.test.ts` 红 1 条，已恢复。
- 故障隔离：把单服务器连接失败改为向外抛出，`runtime.test.ts` 红 1 条，已恢复。
- 派生白名单：破坏尾部星号识别，`resolve.test.ts` 定向用例红 1 条，已恢复。
- 服务端秘密回显：移除工具结果遮罩，`runtime.test.ts` 红 1 条，已恢复。
- 后置名称冲突：忽略能力工具占用表，`runtime.test.ts` 红 1 条，已恢复。
- Host 准备顺序：跳过用户 MCP 配置解析，`mcp-runtime-failure.test.ts` 红 1 条，已恢复。
- 二进制秘密：跳过附件秘密字节判定，`runtime.test.ts` 定向用例红 1 条，已恢复。
- 审批对象归属：把审批查询退回按名称匹配，`runtime.test.ts` 后置冲突用例红 1 条，已恢复。
- 写入前总量校验：把遮罩后总量校验移到 Blob 写入之后，`result.test.ts` 红 1 条，已恢复。
- 可选空字符串：把“提交空字符串”重新解释为省略，`elicitation.test.ts` 红 1 条，已恢复。
- 最终工具槽：跳过 `toolFinalizers`，core `tool-extensions.test.ts` 红 1 条，已恢复。
- 后置 MCP 对账：让 MCP 最终化器原样返回重复工具，`runtime.test.ts` 红 1 条，已恢复。
- 辅助选项自由值：忽略 `allowCustom` 分支，CLI `prompt.test.tsx` 红 1 条，已恢复。
- CLI 多选交互：跳过 `multiple` 分支，CLI `prompt.test.tsx` 红 1 条，已恢复。
- CLI 多选协议回复：丢弃 `choiceIds`，CLI `requests.test.ts` 跨层用例红 1 条，已恢复。
- 派生局部冲突诊断：把诊断恢复为每次最终化都上报，MCP `runtime.test.ts` 红 1 条，已恢复。
- 桌面受信任确认：对调 trusted 判断，`mcp-settings.test.tsx` 红 1 条，已逐字节恢复。
- 桌面测试状态失效：保留保存前的测试快照，`mcp-settings.test.tsx` 红 1 条，已逐字节恢复。
- 桌面字段校验：绕过无效配置阻断，`mcp-settings.test.tsx` 红 1 条，已逐字节恢复。
- 桌面秘密三态：把 preserve 错改为 delete，`mcp-secret-editor.test.ts` 红 1 条，已逐字节恢复。
- 并发配置更新：修复前并发删除与启用会丢失删除结果，`manage.test.ts` 红 1 条；加入同存储
  串行队列后通过。
- 审批策略升级：修复前已启用服务器从 ask 改为 trusted 后仍保持启用，
  `manage.test.ts` 与 CLI `mcp.test.ts` 各红 1 条；权限升级收敛到共享状态转换并强制停用后通过。
- HTTP 探测回退：修复前兼容服务器把 `server/discover` 返回为 500 时，`sdk-http.test.ts` 新增
  用例红 1 条；仅对 SDK 类型化的探测 5xx 建立新连接走旧协议后通过。
- 桌面测试结果顺序：移除最后请求序列判断后，`mcp-center.test.ts` 收到 `new` 后又提交 `old`，
  红 1 条；已逐字节恢复。
- 工作区授权边界：反转“未授权才请求审批”的判定，`boundary.test.ts` 红 2 条，已逐字节恢复。
- 工作区授权失效：跳过连接配置更新时的授权清除，`manage.test.ts` 红 1 条，已逐字节恢复。

## 验证记录

- `pnpm typecheck`：22 个工作区项目通过。
- `pnpm lint`、`pnpm verify`、`pnpm check:no-placeholder`、`git diff --check`：通过。
- MCP 及受影响路径定向测试：178 条通过；桌面 sidecar 额外从临时生产包树直接导入
  `@modelcontextprotocol/client`，验证其完整运行时依赖闭包可解析。
- `pnpm test`：已执行，MCP 新包通过；根任务在 Windows 上因既有平台基线失败返回非零。
  已单独复跑本次变更相关测试，未把这些失败归因成或伪装成本次完成项。
- 2026-08-27 PR 前增量复核：MCP 包 36 条、core 7 条、Host 14 条、CLI 22 条、app 3 条，
  合计 82 条通过；遵照提交要求未再次运行全量测试。
- 2026-08-27 安全复审修订后的增量复核：MCP 41 条、core 170 条、Host 44 条、CLI 28 条、
  app 19 条、context 20 条通过；桌面铺包文件 34 条通过、1 条因仓库已记录的 Windows
  `SIGTERM` 无法触发优雅收尾而失败。该文件本次新增的 MCP 客户端依赖闭包断言已单独复跑通过。
  合计 356 条增量断言通过；未运行根级全量测试。
- 受影响的 core、MCP、Host、CLI、app、context、desktop 共 7 个包 typecheck 通过；对应
  lint、`pnpm verify`、`pnpm check:no-placeholder` 与 `git diff --check` 通过。
- 第三轮独立审查修订后，MCP 43 条、core 63 条、CLI 97 条、Host 15 条、app 17 条，
  合计 235 条直接相关断言通过；变异恢复后又定向复跑最终化器、后置对账与辅助选项 68 条通过。
  7 个受影响包 typecheck 与修改所及 4 个包 lint 通过，仍未运行根级全量测试。
- 第四轮独立审查修订后，新增三项变异均由对应定向用例杀死并逐字节恢复。PR 前最终增量复核：
  MCP 44 条、core 98 条、CLI 71 条、Host 15 条、app 17 条，合计 245 条通过；7 个受影响包的
  typecheck 与 lint、`pnpm verify`、`pnpm check:no-placeholder`、Prettier 和 `git diff --check`
  均通过。遵照提交要求，未运行根级全量测试。
- MCP 设置界面检视修订并 rebase 最新 `origin/main` 后，app 的 MCP 配置、设置框架、应用行为与
  新增快捷键设置 6 个文件共 78 条定向用例通过；app typecheck、lint、受影响文件 Prettier、
  `pnpm verify`、`pnpm check:no-placeholder` 与 `git diff --check` 通过。遵照提交要求，未运行
  根级全量测试。
- 2026-08-28 MCP 插件页重构：将完整交互 UX 初稿写入 `design.md`，MCP 从设置迁入插件页；修复
  前端下划线 ID 规则、导入后显示名编辑、完整工具定义回读和“测试成功后启用”流程。app 受影响
  范围 8 个文件共 45 条定向用例通过，app typecheck、受影响文件 lint 与 `git diff --check`
  通过；MCP SDK 的配置、导入、命名、stdio、Streamable HTTP 与运行时 24 条定向用例通过，Host
  的 RPC、派生运行与失败恢复 7 条定向用例通过。未运行根级全量测试。
- 2026-08-28 提交前独立检视修订：将“测试并启用”收敛为 Host 单次原子操作，并以测试配置快照
  做一致性校验；导入预览复用运行时稳定 ID 归一化、拒绝归一化重复项，返回修改时撤销旧替换授权；
  详情与工具视图增加请求锁、局部错误恢复和过期测试结果隔离。app 8 个受影响文件 93 条、Host
  3 个 MCP 文件 8 条、plugin-mcp 53 条定向用例通过，共 154 条；app 与 Host
  typecheck、lint、生产构建、受影响文件 Prettier 和 `git diff --check` 通过。未运行根级全量测试。
- 2026-08-28 兼容性与检视修订：真实 DashScope WebSearch 配置由探测 HTTP 500 恢复为协议
  `2024-11-05`，发现 `bailian_web_search`；plugin-mcp 63 条、app 103 条、Host 14 条、CLI 19 条、
  pre-push 选择器 72 条，共 271 条增量用例通过。四个受影响包 typecheck 与 lint 通过。撤回
  `member.ts` 下游精确化与 CLI 单文件覆盖率门禁改动；未运行根级全量测试。
- 2026-08-29 工作区持续授权与审批卡片修订：plugin-mcp 69 条、core 协议 36 条、
  Host 26 条、app 57 条、CLI 43 条，共 231 条直接相关断言通过。五个受影响包的
  生产构建、typecheck 与 lint 通过；`pnpm verify`、`pnpm check:no-placeholder`、Prettier 和
  `git diff --check` 通过。工作区授权边界与连接配置变更失效均执行变异检验并恢复；
  未运行根级全量测试。

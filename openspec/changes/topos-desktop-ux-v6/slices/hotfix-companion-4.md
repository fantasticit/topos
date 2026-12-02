# 热修 4：伙伴主会话归档保护与恢复

## 范围与根因

- 首步已执行 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary confirm openspec/changes/topos-desktop-ux-v6/design.md`，本会话登记成功。未操作真机 TOPOS_HOME，所有写入验证均使用独立临时数据。
- 场景：002 持续对话入口、102 任务归档、149 自动归档的行为修复；无界面布局或样式改动；归档接口新增持续会话拒绝说明。已对照设计包 `light-002.png`、`dark-002.png`，未把原型样本写入产品。
- 原因：`ensure-main` 重接会话不清除旧 `archived` 标记；直接解析仍拒绝已归档会话。手动归档没有持续身份保护；任务注意力快照还遗漏了隐藏声明，导致普通列表之外的待处理视图仍可能显示主会话。
- 真实 RPC 复现先失败：主会话写入旧归档标记、移除内存条目后，打开仍保留归档标记。补充的注意力快照断言也先失败，确认遗漏入口。

## 实施与公共契约

- 复用通用展示声明：`identity`、`hidden: true`、`reusable: false` 同时成立即贡献方维护的持续会话；在公开 `PluginSessionPresentation` 注释中明确语义，不增加插件专有分支或新的展示字段。
- `archiveSession` 在中断、关闭作用域、移除内存及释放锁之前拒绝持续会话，稳定错误码 `SESSION_PERSISTENT`。普通任务保持原行为。
- 注意力快照遵守隐藏声明；待处理完成入口将持续会话视为保留项，仅标记已读。自动归档和历史维护候选保护复用同一持续身份判据，排除冷会话。
- 新增可选公开端口 `PluginSessionInitializationAccess.restoreSession(sessionId, workspaceId): Promise<boolean>`。认证所有者才取得该端口，核对工作区、持久所有者与持续声明；其他所有者不能解除归档。返回 `false` 表示没有可恢复的磁盘会话，由插件决定重建。
- 恢复在会话操作串行区内进行，通过正常创建入口取得会话写锁，再在归档文档事务内写 `topos.session.restored` 扩展事件并清除标记。事件不进入模型或界面；同一归档标记已记账时不重复追加，普通历史恢复时间记账仍保留。
- `ensure-main` 经公开端口恢复；缺失时更新档案及会话链接到新 ID。静态问候继续使用已有的“历史无消息才写入”规则。重置资料后的新会话先进入初始化状态，避免误判为丢失会话再次更换 ID。
- 后台服务启动时遍历所有工作区已有、未删除的伙伴档案，执行主会话检查；不新建默认档案，不改变伙伴自身的归档状态。每次启动可重复执行，恢复幂等。

## 验证记录

- `pnpm --filter @topos/plugin-acceptance exec vitest run test/host/companions-archive-recovery.test.ts test/host/companions-session-wire.test.ts`：3 个用例通过，真实 RPC 覆盖误归档恢复、直接解析、问候唯一、恢复事件唯一、归档接口保护、任务快照隐藏、批量完成保留、真实后台服务启动迁移、目录缺失重建及原有重置路径。
- `pnpm --filter @topos/host exec vitest run test/storage/auto-archive.test.ts test/session-initialization.test.ts test/archived-sessions.test.ts test/task-inbox.test.ts`：14 个用例通过，覆盖归档标记兼容、所有者拒绝、并发恢复幂等、冷会话自动归档排除及普通任务归档。
- `pnpm --filter @topos/plugin-companions exec vitest run test/background.test.ts test/control.test.ts test/default-companion.test.ts test/session-identity.test.ts test/executor.test.ts`：26 个用例通过，包含重复启动检查以及默认档案、实例执行与身份回归。
- `pnpm --filter @topos/plugin-contract exec vitest run test/session-identity.test.ts`：6 个用例通过，覆盖公开身份解析。
- 受影响包 `@topos/host`、`@topos/plugin-companions`、`@topos/plugin-node-api`、`@topos/plugin-contract`、`@topos/plugin-acceptance` 分别执行 `typecheck` 和 `lint`，均通过。宿主消费本地声明产物，因此先执行 `pnpm --filter @topos/plugin-node-api build` 刷新新增可选端口的类型声明；构建通过，未生成受跟踪的产物改动。
- 变异：临时删除 `history-facts.ts` 中持续身份候选保护，针对自动归档用例运行后 **1 条失败**，实际归档数量从 1 变为 2；随后逐字节还原（SHA-256 比对一致），重新验证正常实现。
- Sumi：`node ./node_modules/@fantasticit/sumi/dist/bin.js run check` 通过（delta，`check#r20261128091457981-d82201`）；5 条信息项为相对基线的受保护路径提示，无阻断发现。定稿复核 `check#r20261128091758866-006ad5` 因运行期间修订本回执而作废；已冻结全部文件后按 next 重跑，最终结果见本会话最终汇报。
- 未运行全仓测试、全量联调、提交或推送；未修改 lockfile、未新增依赖。

## 真机待验与限制

- 指挥在现有开发版数据启动后确认旧主会话无需点击即可解除误归档；侧栏打开原历史，重复启动无重复问候与恢复事件。
- 实际任务列表、待处理视图及批量操作不再纳入主会话；自动归档仍处理普通闲置任务。
- 两个进程同时打开同一主会话仍遵守现有会话锁，不自动接管其他存活进程。真实多窗口与重启生命周期需真机核对。
- 本次未修改真机数据、未启动桌面程序。无待裁决的新接口；可选恢复端口缺席的旧宿主保留原有打开路径，无法承诺该宿主具备自动恢复能力。

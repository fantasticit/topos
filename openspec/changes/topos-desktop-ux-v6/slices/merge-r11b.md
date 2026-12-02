# R11b 集成合并内容回执

本轮实际合入分支为 `codex/ux6-r11b`，只解决内容冲突及合并直接产生的检查问题，未操作 git index、提交、引用或锁文件。场景承接 R11b 的 002、055；没有新增场景或声称完成真机验收。

## 内容与保留策略

- `design.md`：完整保留集成侧 R11a、R11c 与合入侧 R11b 记录，不回退 R3/R4 用户反馈。
- `CompanionApp.tsx`：保留平台固定会话交接、身份头像、动作与抽屉入口；继续使用集成侧公开位置端口，管理页的选择与分页参与导航历史。实例选择与分页一次写入同一位置。
- `ProfileView.tsx`：保留合入侧基本资料、记忆、能力三个分区及串行保存、编辑检查点；不恢复旧自绘对话或重复模型选择。
- `port.ts`：同时保留位置订阅、编辑检查点与平台会话打开能力。
- `ChatComposer.tsx`、`Messages.tsx`：接受删除，输入与消息使用已接入的平台组件，避免恢复第二套界面。
- `surface-bridge.test.ts`：同时保留导航状态边界与编辑检查点解析用例。
- `v6.ts`：同时导出 `BackButton` 与 `IdentityAvatar`。
- 自动合并后的 `AppWorkspace.tsx` 与 `ConversationWorkspace.tsx` 分别达到 501、503 行有效代码：合并同源导入、集中传递相邻属性、简化单次读取函数声明；行为与调用关系保持不变，行数与复杂度门禁通过。

没有新增公共接口；合入分支本身的新增接口仍以 [R11b 回执](r11b.md) 为准。未改其他 Q 组页面与运行设置结构。

## 验证

- `pnpm --filter @topos/plugin-contract typecheck`、`pnpm --filter @topos/ui typecheck`、`pnpm --filter @topos/plugin-node-api --filter @topos/plugin-runtime --filter @topos/app --filter @topos/host -r typecheck` 及 `pnpm --filter @topos/app --filter @topos/host --filter @topos/plugin-companions -r typecheck`：最终对应包全部通过；应用最后整理后另跑 `pnpm --filter @topos/app typecheck` 通过。
- `pnpm --filter @topos/plugin-companions --filter @topos/plugin-contract --filter @topos/ui -r lint`，其余 node-api、runtime、app、host 的包级 lint：最终全部通过。曾出现的行数和复杂度错误均已处理，未放宽规则。
- `pnpm --filter @topos/plugin-companions exec vitest run test/surface/conversation.test.tsx test/surface/port.test.ts test/session-identity.test.ts test/control.test.ts test/default-companion.test.ts test/sidebar.test.ts test/plugin.test.ts test/instance-runtime.test.ts`：8 文件、30 用例通过；jsdom 中 antd 对话框测量保留一条 `height: NaN` 警告，无未处理异常。
- `pnpm --filter @topos/plugin-contract exec vitest run test/surface-bridge.test.ts test/sidebar-section.test.ts test/session-identity.test.ts`：3 文件、17 用例通过。
- `pnpm --filter @topos/app exec vitest run test/app/routing/session-open.test.ts test/app/shell/sidebar-visibility.test.tsx test/features/models/ui/composer-configure.test.tsx`：3 文件、4 用例通过。
- `pnpm --filter @topos/host exec vitest run test/session-initialization.test.ts test/user-profile.test.ts`：2 文件、5 用例通过。
- `pnpm --filter @topos/plugin-runtime exec vitest run test/session-projections.test.ts`：1 文件、7 用例通过。上述合计 63 用例，未跑全仓测试。
- 直接依赖 `@topos/plugin-contract`、`@topos/ui`、`@topos/plugin-ui-api`、`@topos/plugin-node-api` 的现有 build 通过，用于更新陈旧本地 dist。首次类型与运行时失败已通过源码和 dist 对照定位，没有为旧产物改协议。
- 新增导航历史回归：打开创建界面会写位置，恢复列表不会调用创建或会话打开；去掉 `usePageLocation` 的端口接线后 1 条失败，逐字节还原后通过。变异输出在 `/tmp/topos-merge-r11b-mutation.log`。
- `impeccable detect --json` 对冲突相关界面文件返回 `[]`。`git diff --check` 通过，源码及 change 无合并冲突标记。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：`r20261128023517115-daea27`，delta，PASS、退出 0；仅有基准范围的 control 信息提示。本回执落盘后再运行一次检查，最终结果交由会话汇报。

## 指挥接手

8 个冲突路径的内容已处理，但 index 仍保留 UU/UD，需指挥执行暂存与合并提交；本轮没有尝试写 git 元数据。无需新增产品裁决。需要真机复验平台对话身份、设置抽屉亮暗与窄窗、编辑失败恢复、Tab/Esc 与焦点返回、连续导航历史；沿用 R11b 已列出的其他未完成项，不把静态检查当作原生验收。

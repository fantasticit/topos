# 任务

## 1. UX 初稿

- [x] 1.1 初稿 HTML + 亮 / 暗 / 窄窗口三张截图，写进 design.md 与 spec（单独成提交，早于实现）

## 2. 实现

- [x] 2.1 有效值判据单一来源（`mcp-view-helpers.ts`）
- [x] 2.2 编辑器一格、说明随值换、保存透传 / 不带；高级选项偏离缺省即展开
- [x] 2.3 卡片事实行（仅全部加载）、详情「服务概况」一行
- [x] 2.4 用例（结构断言）+ 变异检验：`test/surface/ui/mcp-tool-loading.test.tsx`（11 条）与
      `mcp-view-helpers.test.ts` 一条。变异实测：卡片恒显示 → 红 2；草稿恒写 `toolLoading ?? 'deferred'`
      → 红 2；展开判据丢掉 eager → 红 1；`mcpEditorOf` 丢原值 → 红 2；详情绕过有效值直读行上字段 → 红 1；
      有效值缺省改成全部 → 红 6。均逐字节还原
- [x] 2.5 Wire：`McpCenter` 与 `McpSetupAnswer` 都经 `mcpEditorOf` / `emptyMcpEditor` 进编辑器，
      列表行已由 `mcp-commands.ts` 解码出 `toolLoading`，宿主 `manage.ts` 按缺席保留原值——两条入口无需另接

## 3. 验收

- [x] 3.1 实现截图对照初稿（亮 / 暗 / 窄窗口），偏差写进 design「实现验收」

## 未决

- 初稿于 2026-10-16 经用户确认，含本 change 自定的两条裁决：位置在「高级选项」内；任一高级项偏离缺省时打开编辑器即展开。

## 4. 评审修正

- [x] 4.1 高级选项展开判据挂载时算一次；用例「改回缺省并保存、父组件换进新状态后不自行收起」。
      变异（改回按 `props.state` 每次算）→ 红 1
- [x] 4.2 缺省值单一来源挪到 `src/types.ts`，宿主与界面同取
- [x] 4.3 说明经 `aria-describedby` 关联、移出 `<label>`；用例守关联。变异（删掉 `aria-describedby`）→ 红 1

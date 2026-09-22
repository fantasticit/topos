# 任务

- [x] v2 UX 初稿及 spec 已就绪：S1 v2，2026-09-22。按用户局部参考图调整目录为垂直居中的独立短横线，去掉竖线；v1 保留作历史对照。
- [x] v2 Red：原实装截图中的连接竖线和靠上排列与用户参考图冲突；现有目录用例已覆盖用户与助手的锚点、悬停摘要及点击定位。
- [x] v2 Green / Refactor：横线组在目录可用高度垂直居中，移除连接竖线；选中态用较长、较深的横线。
- [x] v2 Wire：真浏览器复核横线组纵向中心与目录中心均为 `385px`，连接伪元素为 `none`；v2 实装截图已归档。目录行为用例、类型检查、lint 与格式检查均通过。
- [x] UX 初稿及 spec 已就绪：S1 v1，2026-09-22。设计尚未经用户确认；需求未要求先评审。
- [x] Red：为双标题、右列监控、消息目录与定位补行为用例。
- [x] Green：实现右侧工作区和对话目录。
- [x] Refactor：复用现有活动、工作项与预览状态，检查文件长度与主题。
- [x] Wire：从会话工作区接入；覆盖窄窗口、键盘焦点与定位。
- [x] 对照 S1 验收：宽屏、窄屏实装截图见 `assets/conversation-inspector-implemented-desktop.png` 与 `assets/conversation-inspector-implemented-compact.png`。截图使用仓库内虚构会话。初稿的活动示例与实装数据不同；三区结构、独立标题及目录位置一致。

## 验证记录

- 消息摘要变异检验：把摘要固定为错误内容，新目录用例 1 条变红；逐字节还原后变绿。
- `pnpm --filter @topos/app test`：595 个测试文件、4023 条用例通过。
- `pnpm --filter @topos/app test:browser`：19 个测试文件、75 条浏览器用例通过。
- `pnpm --filter @topos/app typecheck` 与 `pnpm --filter @topos/app lint`：通过。

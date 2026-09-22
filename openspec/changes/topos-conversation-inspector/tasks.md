# 任务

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

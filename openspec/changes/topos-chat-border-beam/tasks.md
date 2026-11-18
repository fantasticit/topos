# 任务与证据

- [x] 用户确认五节边界（2026-11-18，“按建议”）。
- [x] 实现前创建 UX 初稿图片、可编辑源、design 与 spec；S1–S4 覆盖默认、动效三帧、暗色和减少动态效果。
- [x] 接入真实普通 / 待答输入框，覆盖聚焦、busy、禁用与减少动态效果。
- [x] 状态测试 3/3；应用类型检查、改动文件 ESLint、Sumi delta check 通过。
- [ ] 原生桌面亮暗、窄窗证据；未完成时不得宣称原生验收通过。

## 验证证据

- `pnpm --filter @topos/app exec vitest run test/features/conversation/ui/composer/composer-beam.test.tsx`：3/3，包含内部焦点移动、忙态、减少动态效果、草稿身份与禁用。
- 手工变异：移除 busy 的激活分支，2 条失败；逐字节还原后 3/3。
- `pnpm --filter @topos/app typecheck`：依赖包构建后通过。
- `pnpm --filter @topos/app exec eslint`（三个改动 TSX 文件）：通过。
- `sumi run check` delta：通过。
- 实际 Vite 页面：聚焦 data-active、根 overflow visible；系统减少动态效果下无运行中的根动画，恢复后重新激活；680px 视口输入框宽 648px，无横向溢出。亮暗主题及窄窗浏览器截图属于辅助证据，不替代原生验收。
- 调试记录：jsdom 的默认 animationEnd 不含 animationName，改用显式事件属性；减少动态效果不能简单移除根动画，否则库淡出生命周期不会结束，现用零时长完成后恢复。首次类型检查缺少新 worktree 的包构建产物，构建应用依赖后通过；未改类型检查配置。

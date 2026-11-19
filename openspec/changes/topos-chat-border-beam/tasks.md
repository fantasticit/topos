# 任务与证据

- [x] 用户确认五节边界（2026-11-18，“按建议”）。
- [x] 实现前创建 UX 初稿图片、可编辑源、design 与 spec；S1–S4 覆盖默认、动效三帧、暗色和减少动态效果。
- [x] 接入真实普通 / 待答输入框，覆盖聚焦、busy、禁用与减少动态效果。
- [x] 状态测试 3/3；应用类型检查、改动文件 ESLint、Sumi delta check 通过。
- [x] 原生桌面亮暗、窄窗截图就绪；构建源码提交 d4fc25159，运行 macOS Tauri debug + 本 worktree 的 Vite 5186，非浏览器夹具。

## 验证证据

- `pnpm --filter @topos/app exec vitest run test/features/conversation/ui/composer/composer-beam.test.tsx`：3/3，包含内部焦点移动、忙态、减少动态效果、草稿身份与禁用。
- 手工变异：移除 busy 的激活分支，2 条失败；逐字节还原后 3/3。
- `pnpm --filter @topos/app typecheck`：依赖包构建后通过。
- `pnpm --filter @topos/app exec eslint`（三个改动 TSX 文件）：通过。
- `sumi run check` delta：通过。
- 实际 Vite 页面：聚焦 data-active、根 overflow visible；系统减少动态效果下无运行中的根动画，恢复后重新激活；680px 视口输入框宽 648px，无横向溢出。亮暗主题及窄窗浏览器截图属于辅助证据，不替代原生验收。
- 调试记录：jsdom 的默认 animationEnd 不含 animationName，改用显式事件属性；减少动态效果不能简单移除根动画，否则库淡出生命周期不会结束，现用零时长完成后恢复。首次类型检查缺少新 worktree 的包构建产物，构建应用依赖后通过；未改类型检查配置。

## 原生验收（实现截图）

源码提交：`d4fc25159`，2026-11-18。使用该提交构建的 Tauri WKWebView，临时 app 外壳只用于让原生自动化识别开发二进制，UI、宿主与插件均取本 worktree 构建。独立 `TOPOS_HOME`，引导中创建“Beam 验收”工作区，连接仅返回模型列表的 127.0.0.1 临时服务，未调用外部模型、未发送任务。

- [亮色原生窗口](assets/live-light-d4fc25159.png)
- [暗色原生窗口](assets/live-dark-d4fc25159.png)
- [窄窗原生窗口](assets/live-narrow-d4fc25159.png)（系统 Window → Move & Resize → Left，截图 1512px 宽 / Retina 2x，约 756pt）

![暗色原生实现](assets/live-dark-d4fc25159.png)

真实操作：输入草稿，收起侧栏，进入外观设置切换为暗色，回到输入框后草稿保留；系统菜单缩窄窗口，输入及工作区、权限、模型和发送入口仍可见。流光仅沿边缘，保留现有内容背景。亮暗截图保留原生窗口圆角和系统窗口共享控件。

`pnpm --filter @topos/app build` 成功（Vite 6.4.3，51.80s）；既有大 chunk 提示仍在，未为本次效果更改构建阈值。未实测模型回复 / 取消、真实附件上传、图片主题或 Windows WebView2；本次没有修改其原有处理逻辑。

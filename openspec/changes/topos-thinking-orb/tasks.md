# 任务与验收

- [x] 用户确认初始边界；在 Beam a80d5b344 后独立开发。
- [x] V1 初稿先行提交 f5ba8e598；用户随后用截图将目标修订为底部发送 / 停止按钮。
- [x] 创建 B1–B4 v2 初稿、可编辑源及覆盖规格；v1 明确标记为被替代。
- [x] 撤回未提交的段头接线；共享按钮 busy 时使用 20px working Orb。
- [x] 验证停止 / 发送、禁用、主题、暂停与恢复，运行受影响检查。
- [x] 归档原生亮暗、窄窗及停止后截图；源码提交 ce3873332。

## 浏览器行为证据

实际渲染本 worktree 的共享 `ComposerSendButton`，不维护文案 / 颜色 / 像素断言用例。

- busy 时按钮为停止且 aria-busy=true，Canvas 为 20px；点击仅 stop=1、send=0。切回空闲 Canvas 数量为 0，点击后 stop=1、send=1；禁用状态下 DOM click 不再增加任何回调。
- Canvas 连续采样：正常 14 个不同帧，应用减少动态效果后 1 帧，恢复后 13 帧；系统减少动态效果稳定后 1 帧，离屏稳定后 1 帧；回到可见页面和视口后恢复为 14 帧。采样间隔仅作为轮询 tick，不以固定等待时间判定状态。
- 手工变异：将 paused 强制设为 true，动画播放断言失败（只有 1 个帧）；逐字节还原后相同探针通过（14 帧），恢复后代码无 diff。
- 应用与共享 UI 类型检查通过；两份改动 TSX 的 ESLint、CSS 的 Prettier 检查通过。UI 构建与应用生产构建通过（Vite 58.64s）；原有大 chunk 提示未修改阈值。Sumi delta 检查及 commit 钩子通过。

## 原生验收（实现截图）

2026-11-18，源码提交 `ce3873332`。实际 Tauri WKWebView，前端来自 Orb worktree 的 Vite 5190；后端源码未改，未改动依赖复用 Beam 基线构建产物，依赖闭包在本 worktree 重新铺设。使用独立测试数据和 127.0.0.1:5202 可控 SSE 模型服务，不调用外部供应商。

- [暗色运行按钮](assets/live-dark-ce3873332.png)
- [亮色及窄窗运行按钮](assets/live-light-narrow-ce3873332.png)：原生 Window → Move & Resize → Left，约 756pt 宽。
- [停止后恢复发送箭头](assets/live-stopped-ce3873332.png)

![原生亮色窄窗按钮 Orb](assets/live-light-narrow-ce3873332.png)

从输入区发送“Orb 按钮验收（仅本机模拟流）”，实际宿主进入运行，空草稿的底部按钮出现 Orb。切换深浅主题后粒子与按钮表面保持对比，段头仍为原状态标记。点击该按钮后运行停止、思考标记撤下、按钮名称恢复发送并显示箭头。未测试外部供应商出字、真实附件上传、自定义皮肤和 Windows WebView2；本次不改变这些处理逻辑。

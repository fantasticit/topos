# 任务与证据

- [x] 读取项目约束，独占 worktree，复述并记录边界（沿用 5 条常设约束）。
- [x] 浏览器真实组件复现：卡片未重挂载，文件区域每段往返约 36px。
- [x] UX 三帧初稿及 spec 在提交 `44392a791` 先行归档。
- [x] 实施正文 DOM 微任务测量与同步高度提交，保留异步尺寸测量与阅读锚点。
- [x] 浏览器逐帧对照、类型检查、lint，结果见下。
- [x] Sumi delta 检查通过：`r20261205130909863-979fbc`。
- [ ] 原生桌面亮暗和窄窗验收证据；本次不声称完成真机验收。

## 根因与验证

原实现只依靠 ResizeObserver 更新绝对定位轮次对应的虚拟画布高度。Markdown 子组件独立提交内容，出现正文已经增高、画布和贴底仍是旧高度的中间帧。只在父组件布局效应同步测量的第一种方案仍复现往返，已撤下；最终在 DOM 变更后的微任务同步测量，覆盖独立提交。

复现入口：[夹具](assets/acceptance.html) 使用真实 TranscriptPane、RequestCard、ImageFileGrid 和缩略图提供方，数据与取图端口由内存替身提供；不是原生客户端证据。开发服务器在 5191 端口，用 `/@fs/<worktree>/openspec/changes/topos-streaming-card-stability/assets/acceptance.html` 打开，再运行 [手工逐帧采样脚本](assets/measure.mjs)。脚本每三帧追加一段，连续采集 60 帧，并核对上翻阅读和图片区域异步增高；setTimeout 仅作绘制后的采样 tick，不以固定墙钟等待判断成功。

[原始数据](assets/browser-results.json)：

- 暗色 1260×900 和暗色 480×740：恢复旧实现后往返幅度均为 36.171875px，分别记录 20 次布局偏移；恢复修复后为 0.4765625px（滚动坐标取整），布局偏移 0 次。
- 亮色 1260×900 修复后同样为 0.4765625px、0 次布局偏移。归档对照批次的亮色旧版样本受到开发热更新时序影响，未复现；不把该样本计作旧版成功证据。
- 三档均未卸载产物区域和授权卡；上翻阅读前后 scrollTop 一致，异步增高后底部间距为 0。
- 旧实现反例采集结束后逐字节还原修复文件；未增加表现层 Vitest 断言。
- `pnpm --filter @topos/app typecheck` 退出 0。
- 源文件定向 ESLint 退出 0；Impeccable 检测返回 `[]`。验收脚本与夹具另行通过 ESLint。
- `reading-anchor.test.tsx`、`pinned-state.test.ts` 共 16 条现有测试通过。

## 交付范围

代码修复与浏览器验收已验证；完整桌面原生验收仍未完成。未打安装包、未推送、未合并。授权状态、卡片外观、失败和取消语义不变。本次只改通用转录测量链路；不外推 Windows WebView2 或 macOS WKWebView 的最终表现。

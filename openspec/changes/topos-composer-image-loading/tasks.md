# 任务

- [x] 确认边界并登记Sumi。
- [x] 定位两块64px首报前占位与任务重挂载链路。
- [x] UX初稿源、图片和规格先于实现归档。
- [ ] 独立提交设计后实施高度修复与图片渐显。
- [ ] 格式、lint、类型、构建、Sumi检查。
- [ ] 浏览器复验与原生亮暗、窄窗证据。

## 浏览器验收（夹具，非原生窗口证据）

- 真实 `PluginComposerAddons` 两块框内扩展首次挂载高度 `[0, 0]`，切换 key 重挂载后仍为 `[0, 0]`。等待宿主响应期间不再多占128px。
- 真实 `ProgressiveImage` + 启用上下文：宽度始终320px，状态依次为原图透明且0画布 → 2画布 → 原图恢复且0画布；播放后无循环与残留。
- 原生图片error事件触发一次，透明度恢复，0画布；减少动态效果时不隐藏原图，0画布；加载中卸载时透明度从0恢复，0画布。
- 读取用户安装的原生窗口用于定位问题，不把旧版本窗口当成本次实现证据。
- 本次纯UI改动不涉及核心协议、作用域、事件与持久化，按testing规则不新增布局或文案断言单测。
- WebGL上下文不可用时，原图透明度恢复且0画布。
- 类型：`pnpm --filter @topos/ui typecheck`、`pnpm --filter @topos/app typecheck` 通过。
- ESLint与Prettier对改动的TS/TSX/CSS文件通过；`git diff --check`通过。
- `pnpm --filter @topos/app build`通过（保留现有大chunk警告）；`sumi run check` delta通过。
- runtime检查要求干净提交后的`verify:affected`回执，后续继续执行。

# 任务

- [x] 确认边界并登记Sumi。
- [x] 定位两块64px首报前占位与任务重挂载链路。
- [x] UX初稿源、图片和规格先于实现归档。
- [x] 独立提交设计后实施高度修复与图片渐显。
- [x] 格式、lint、类型、构建、受影响测试与Sumi delta检查。
- [x] 浏览器复验。
- [ ] 原生亮暗、窄窗任务证据（自动化工具故障，未完成）。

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

## 最终验证与剩余阻塞

- 实现提交：`80bf488d7`；设计独立提交：`8b9aff6f7`。
- `pnpm verify:affected`通过；BDD 13场景、93步骤通过。
- 6份独立评审、13条目无代码阻断项；存在一条非阻断建议：可见性判断可进一步拆分。原始结果由独立Codex进程生成；该进程提交时不能写公共Git状态目录，父会话随后原样执行Sumi提交命令，6份均被接受。
- 原生开发二进制已编译并启动，使用隔离TOPOS_HOME和临时原生应用外壳；原生窗口实际加载本次代码。尚无本次任务的合格亮暗/窄窗截图，不把引导页或旧版窗口作为验收证据。CUA先后发生ScreenCaptureKit -3812、input_required失败及运行时重置；最后一次状态读取耗时约284秒且绑定变量已丢失。
- 图片跨域且不允许读取像素时，保留静态原图；减少动态效果、WebGL不可用和特效失败也保留静态原图。
- runtime门禁尚未通过原生证据项；未推送、未创建PR，不声明全量验收完成。

## P2 修复轮

- [x] 保留评审复现：交接帧和下一帧opacity为0；缩略图caption位于两层CANVAS之下。
- [x] 用户明确要求修复两个P2并更新PR；补充边界、UX v2及规格。
- [x] v2初稿独立提交后修复两个问题。
- [x] 真实组件复验、类型、lint、格式、构建与Sumi delta检查。
- [x] 更新PR说明与复现证据，保留原生验收证据未齐的真实状态；代码推送使用项目配置的草稿门禁核验。

### P2 浏览器复验

- [修复前](assets/browser-p2-before.json)：亮色1280px、暗色1280px、暗色430px三个场景均失败；交接帧及下一帧opacity=0，文件名与修改标记均被画布覆盖。
- [修复后](assets/browser-p2-after.json)：相同三个场景全部通过；交接两帧opacity=1，原有160ms链接过渡恢复；两种元数据均位于画布上方，画布最终清空，0页面异常。
- 使用真实MarkdownBody和ImageFileTile。调试脚本首次复验因Vite热更新版本的Context身份不一致而超时，已核对实际import URL并绑定同版本后重跑，不将该超时记为产品回归。
- 类型、ESLint、Prettier、UI构建、app生产构建和Sumi delta通过；Impeccable detector报告空列表。
- 本段证据为浏览器组件验收，不是原生窗口附件。
- 新增样式状态的错误、加载中卸载与减少动态效果路径复验通过，原有opacity和transition均正确恢复。
- 本轮实现提交9f5abf1da重新运行`pnpm verify:affected`，测试回执已生成；BDD 13场景、93步骤全部通过。

# 任务

- [x] 记录 nslide 源提交，构建、打包并校验两个 SDK tarball。
- [x] Red：补宿主 PPTX 直通提供方与组合顺序用例。
- [x] Green：实现 PPTX 直通提供方，保留其它 Office → PDF 行为。
- [x] Red：补界面 PPTX 模式与预览生命周期用例。
- [x] Green：接入按需加载的 nslide 只读预览组件。
- [x] Refactor：收紧状态、错误与清理边界，保持文件/函数门禁。
- [x] Wire：资料库右栏与会话文件预览共用 `LibraryPreviewBody` 的新模式。
- [x] 变异：改坏 PPTX 模式映射与提供方顺序，确认对应测试会红后逐字节还原。
- [x] 运行包级测试、typecheck、lint、build，并执行亮暗两档视觉验收。
- [x] 复现真实入库 PPTX 被 ZIP 魔数登记后无法进入阅读器的完整数据链。
- [x] 从收录源头登记 PPTX MIME，并兼容已经落库的 ZIP 容器记录。
- [x] 用 ZIP 媒体类型执行真实 SDK 的亮暗 Chromium 回归。
- [x] v2 UX 初稿：明确无内边距、富预览稳定视口与全屏交互。
- [x] Red：覆盖 HTML 全屏权限、富预览展开稳定性与工作面边界。
- [x] Green：移除 HTML/PPTX 宿主内边距并停止对话区富预览高度补间。
- [x] Green：委派 HTML Fullscreen 权限并更新 nslide 嵌入放映的全屏能力。
- [x] 变异：逐项撤回权限、稳定视口与 SDK 全屏实现，确认对应用例准确失败。
- [x] 完成受影响包验证、亮暗视觉验收与桌面打包回归。

## 真实入库回归验证

- 2026-09-29：`@topos/plugin-artifact` 全量测试通过（31 个文件、317 条用例）；
  `@topos/app` 全量测试通过（620 个文件、4361 条用例）。
- 2026-09-29：真实 Chromium 以 `application/zip` 创建 PPTX Blob，亮暗两档均完成 SDK
  导入并画出页面（2/2）。
- 2026-09-29：删除 ZIP 兼容判定后预览模式准确失败 1 条；删除 `.pptx` MIME 映射后收录
  用例准确失败 2 条。逐字节还原后，两份实现文件 SHA-256 分别恢复为
  `7a9906791dc312610927c8f73f6e35633c3846cd45201a6a09c06b7d85341a0f` 与
  `27da7e336eadd58c173708a8df6fcad832a43c634b6936cb518c7351ba235c4e`。
- 2026-09-29：两个受影响包的 typecheck、lint、build 均通过；应用 Vite 生产构建通过，
  仅报告既有的大分块体积警告。

## v2 稳定性与全屏回归验证

- 2026-09-30：真实 Chromium 回归 14/14 通过，覆盖 HTML 脚本与 Fullscreen 权限、
  PPTX 真实 SDK 亮暗渲染与用户手势全屏、资料库及对话区零内边距，以及展开后连续
  30 帧高度波动不超过 0.5px。
- 2026-09-30：移除 HTML `allow="fullscreen"` 后对应用例准确失败 1 条；恢复富预览高度
  补间后稳定性用例测得 289.875px 波动并失败；撤回 PPTX 工作面零内边距规则后资料库
  几何用例准确失败；换回不含嵌入全屏的 `topos.2` 制品后亮暗两条真实 SDK 用例均因
  找不到全屏按钮失败。三份 Topos 实现文件逐字节还原后 SHA-256 分别恢复为
  `e0dc510dfba48128da62b59eaa4193ee4ff1e73f3d72a7aa49e290c1f6315fc4`、
  `c167e00d7f3b8c5d66923b169d6eb1949890c37fd464556bc6b448be4809b0fa`、
  `6d90d49f379c084d555c3766a33b71721ca457ed94e884fdc91e9a44fa3d54de`。
- 2026-09-30：`@topos/app` typecheck、lint、build 通过；桌面包 140 条 Vitest 与 95 条
  Rust 测试通过（另 2 条忽略），并以兼容 SDK 完成真实 sidecar 与应用生产构建。
- 2026-09-30：首次应用全量单元测试 4371/4373 通过；两条失败均为既有活动详情用例
  未先展开终态卡片便读取折叠内容，与 `defaultOpenOf` 已锁定的「所有终态默认收起」契约
  冲突。用例按真实交互展开后再验证失败原因，定向复跑 3/3 通过；完整复跑交由预推送
  门禁执行。

## 带内嵌字体的演示文稿在主窗口打不开（2026-10-29）

- [x] 现场：约 1.6 MB 的演示文稿在应用内显示「未能显示，文件可能已损坏」，同一份文件在 nslide 与 Microsoft PowerPoint 中正常。
- [x] 根因：SDK 把 `ppt/fonts/*.fntdata` 解出后以 `blob:` 地址加载字体，桌面主窗口 CSP（`tauri.conf.json`）的 `font-src` 只放行 `'self' data:` 与插件来源，字体加载被拒后 SDK 整份报错。插件界面的策略（`plugin-surface.ts`）与 `pptx-preview.browser.test.ts` 手写的夹具策略都含 `blob:`，现有夹具又没有内嵌字体，所以测试一直是绿的；「我的文件」能打开、工作区与对话里打不开。
- [x] 证据：同一 SDK、同一文件在 Chromium 中对照——不加策略 3/3 就绪；套用 `tauri.conf.json` 原样策略，两份带内嵌字体的文件失败，控制台为 `font-src` 拒绝 `blob:`；仅给 `font-src` 加 `blob:`，5/5 就绪、无策略报错。
- [x] 修复：主窗口 `font-src` 增加 `blob:`。`blob:` 只指向本页自己创建的对象，不引入外部来源。
- [x] 用例：`topos-desktop/test/font-src-csp.test.ts`（主窗口策略放行 `blob:`，修复前红）；`topos-app` 浏览器用例新增内嵌字体夹具 `pptx-embedded-font.pptx`（在现有夹具中加入 KaTeX_Main-Regular，MIT 许可），放行 `blob:` 时就绪、不放行时失败。变异：去掉 `blob:` 后 desktop 用例红 1 条，已还原。
- [ ] 真机：macOS / Windows 打包应用中复测用户原文件。

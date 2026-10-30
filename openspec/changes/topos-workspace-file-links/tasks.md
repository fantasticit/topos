# 任务

## 根因与 UX 初稿

- [x] 实测链接与图片两种语法在各类路径下的现状（design.md D1）
- [x] 实测方案：sanitize 之后、harden 之前转本地引用，harden 改 `text-only`（design.md D2）
- [x] 定位右栏打开入口（`WorkspaceFileBrowser.loadPreview` / `useWorkspaceFileColumn.open`）与错误透出路径（design.md D4、D6）
- [x] UX 初稿 v0.1 亮 / 暗两版 + 可编辑源（`assets/workspace-file-links*`），**状态：初稿，待确认**
- [x] 用户确认初稿与下列待确认项（2026-10-30，裁决记在 design.md「用户裁决（2026-10-30）」）

## 待确认（2026-10-30 已全部落定，见 design.md「用户裁决」）

1. 点击目标为右栏「工作区文件」页签（而非「文件预览」页签），理由见 design.md D4。
2. 图片语法按文件链接显示、不内联（design.md D5）。
3. ~~绝对路径即使在工作区内也按越界处理，宿主侧解析留作后续 change~~ → **用户裁决推翻**：绝对路径先按文件链接显示，点击时由宿主判定（design.md D3、spec 场景 8）。
4. 越界路径显示「文字 + 降一档原路径」，而非只显示文字（UX-01 ⑤）。
5. 目录超过一页（200 项）时只保证预览打开，不保证目录树选中可见（design.md D4）。
6. 文件不存在的提示放在右栏预览区，不弹全局提示（UX-03）。

## 实现（确认后进行，Red → Green → Refactor → Wire）

- [x] `@topos/ui`：`rehypeLocalReferences` 插件 + 显式 `rehypePlugins` 常量（含 harden `text-only`）；用例 `topos-ui/test/shared/ui/markdown-local-references.test.ts`（树变换）与 `topos-app/test/shared/ui/markdown-local-reference.test.tsx`（经真实 Streamdown 渲染）
- [x] `@topos/ui`：`LocalReferenceProvider` / `useLocalReferenceResolver` 与 `MarkdownLocalReference` 组件；无解析器降级
- [x] `@topos/app`：路径判定纯函数（design.md D3），用例覆盖越界、规范化、锚点与查询串
- [x] `@topos/app`：会话视图注入解析器；`useWorkspaceFileColumn` 支持带序号的打开请求；`WorkspaceFileBrowser` 消费请求并展开目录
- [x] `@topos/host`：`confinedPath` 把 `ENOENT` / `ENOTDIR` 转为 `WORKSPACE_BROWSER_NOT_FOUND`
- [x] `@topos/host`：`workspace.browser.locate`——绝对路径 → 工作区相对路径或拒绝（与读取同一道 `confinedPath`）
- [x] UX-04 补帧（点击后宿主判定越界），单独提交，先于界面实现（初稿 v0.2）
- [x] `@topos/app`：按错误码给三段式提示（UX-03）
- [x] Wire（浏览器用例）：`topos-app/test/integration/workspace-file-links.browser.test.ts`，真实会话视图 + 真实文件栏 hook，宿主为内存替身；亮 1280 / 暗 700 两档
- [ ] Wire（桌面真机）：未做，见下一条
- [x] 变异检验（改坏 → 跑 → `git checkout` 还原，shasum 与 diff 双确认）：
  - 去掉 `rehypeLocalReferences`：单元 7/9 红，浏览器 Wire 2/2 红；
  - `harden` 恢复默认策略：单元 1 红（`test/shared/ui` 145 条中「javascript: / file: / data: 只剩文字」），浏览器 Wire 2/2 红；
  - `locateInWorkspace` 去掉 realpath 复验：1 红（符号链接逃逸）。**如实说明**：去掉之后逃逸仍被随后的 `confinedPath` 以
    `WORKSPACE_BROWSER_LINK` 拒绝，杀死它的是错误码断言，不是「放行了外部文件」；
  - `confinedPath` 去掉末尾 realpath 复验：**存活**（0 红）。这道复验只防「逐段 lstat 之后被并发换成外部软链」的竞态，
    确定性复现需要注入文件系统，本 change 未做；它是既有代码，行为未改；
  - `WORKSPACE_BROWSER_NOT_FOUND` 退回原文透传：3 红。
- [ ] 对照初稿逐项验收，真机截图亮 / 暗 / 窄窗各一，文件名带构建短 SHA

## 已知口子

- 本地引用在没有解析器的插件页面里只能降级显示；插件若要打开自己的文件，需要另行提供解析器。
- 行号锚点（`#L10`）被忽略，只打开文件。
- Windows 盘符绝对路径（`C:\…`、`C:/…`）在 sanitize 一步被当作未知协议剥掉，只剩文字，不走宿主判定。
- 相对路径里经过符号链接（`out/link.png`）不预先请宿主判定：右栏照常打开，预览区显示宿主既有的「无法打开符号链接」。
- 越界结论只在当次渲染内记住；重进会话后绝对路径仍先画成文件链接（判定权在宿主，界面不缓存）。
- 「文件链接」样式写在 `topos-app` 的 `markdown.css`；插件页面若不加载这份样式，降级档的原路径没有等宽底色（行为不受影响）。

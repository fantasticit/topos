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

- [ ] `@topos/ui`：`rehypeLocalReferences` 插件 + 显式 `rehypePlugins` 常量（含 harden `text-only`）；用例覆盖 D1 整张表
- [ ] `@topos/ui`：`LocalReferenceProvider` / `useLocalReferenceResolver` 与 `MarkdownLocalReference` 组件；无解析器降级
- [ ] `@topos/app`：路径判定纯函数（design.md D3），用例覆盖越界、规范化、锚点与查询串
- [ ] `@topos/app`：会话视图注入解析器；`useWorkspaceFileColumn` 支持带序号的打开请求；`WorkspaceFileBrowser` 消费请求并展开目录
- [ ] `@topos/host`：`confinedPath` 把 `ENOENT` / `ENOTDIR` 转为 `WORKSPACE_BROWSER_NOT_FOUND`
- [ ] `@topos/host`：`workspace.browser.locate`——绝对路径 → 工作区相对路径或拒绝（与读取同一道 `confinedPath`）
- [x] UX-04 补帧（点击后宿主判定越界），单独提交，先于界面实现（初稿 v0.2）
- [ ] `@topos/app`：按错误码给三段式提示（UX-03）
- [ ] Wire：转录里点 `out/x.png` 真正打开右栏预览（浏览器用例 + 桌面真机）
- [ ] 变异检验：去掉插件 / 去掉越界判定 / 去掉错误码映射，各记录红了几条
- [ ] 对照初稿逐项验收，真机截图亮 / 暗 / 窄窗各一，文件名带构建短 SHA

## 已知口子

- 本地引用在没有解析器的插件页面里只能降级显示；插件若要打开自己的文件，需要另行提供解析器。
- 行号锚点（`#L10`）被忽略，只打开文件。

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

## 评审修订（Sumi 评审 r20261031025813579-1c4e49，2026-10-31）

- [x] **`..` 前缀合法名误判越界**（behavior / clean-code / `workspace-browser.ts` `lexicalRelative`）：自写的
      `relative.startsWith('..')` 把 `/ws/..env`、`/ws/..cache/a.png` 判成越界，同一文件写成相对路径却打得开。
      改为只问 `containsPath`（同文件早已引入）。用例：`workspace-browser-locate.test.ts`「名字以 .. 开头」。
- [x] **系统错误原文外泄**（behavior / domain / ux）：`locateInWorkspace` 里 `realpath(root)` 与 `realpath(resolved)` 的
      非 `ENOENT` 错误（`ELOOP`、`EACCES`、`ENAMETOOLONG`、根目录缺失）原样外抛，经 `control.ts` 的 `failure`
      带本机路径回到界面，界面再 `notify(messageOf(cause))` 弹出来。修法：
  - 宿主：`notFoundOr` 扩成 `fsFailureOf` 一处翻译——`ENOENT`/`ENOTDIR`→`NOT_FOUND`、`ELOOP`→`LINK`、
    `EACCES`/`EPERM`→`WORKSPACE_BROWSER_DENIED`（新）、其余带 `code` 的系统错误→`WORKSPACE_BROWSER_UNREADABLE`（新）；
    根目录 `realpath` 不存在→既有 `WORKSPACE_ROOT_MISSING`（`realRoot`，消息不含路径）。`locate`、读取、版本检查与
    列目录（`readdir`）共用；
  - 界面：上述码一律转降级档并按码给三段式说明；没有可认的码（连接断开等）保持可点，只提示通用的「请稍后重试」，
    **不再转述任何原文**（design.md D3 表、spec 场景 8）。
  - 根目录缺失经 RPC 复现不了（每次取工作区先 `restoreSandboxRoot`，但它静默吞掉建目录失败），用例直接打
    `locateInWorkspace`。
- [x] **clean-code 四项**：`use-workspace-file-column.ts` 渲染期写 ref → `useStableCallback`；`WorkspaceDirectoryNode` 与
      `workspace-preview-failure` 的两份取文案 → 复用 `report-error.ts` 的 `messageOf`（`browserFailureMessageOf` 一处）；
      三处 `split(/[?#]/)` → `@topos/ui` 的 `shared/lib/local-reference-path.ts`（app 侧同名 re-export）；
      `@topos/ui/shared/ui/app-statics.js` 深引 → `@/shared/ui/app-statics.js`。纯重构，由既有用例守护，无先红。
- [x] **越界后焦点看不见**（ux，`markdown.css`）：降级档被程序聚焦时一律 `outline: none`。改为 `:focus-visible` 画与
      文件链接相同的 `--focus-ring`，鼠标点击不画（design.md D4 末条）。不新增视觉元素，沿用 D7 聚焦态外观。
      用例：`workspace-file-links.browser.test.ts`「键盘点开的绝对路径被宿主判越界后，焦点落在降级档上且看得见」。
- [x] 变异检验（`scratchpad/mut2/run.py`，改坏 → 跑 → 还原，sha1 比对一致）：9 个变异全部杀死，各红 1 条——
      lexicalRelative 退回前缀判断、去 ELOOP 映射、去 EACCES 映射、未知系统错误原样外抛、根目录退回裸 realpath、
      列目录不翻译 readdir、界面退回原文、界面不认 DENIED、降级档焦点环退回 `outline: none`。
- [ ] 真机：WKWebView 对「程序聚焦」的 `:focus-visible` 启发式与 Chromium 是否一致，未在桌面真机验证。

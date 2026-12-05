# 任务

- [x] 实际 HTML 复现：iframe 高624，舞台 bottom672，底部被裁切。
- [x] UX 图片与规格独立提交（`2c42b4a87`），早于实现（`50a93d74d`）。
- [x] 布局桥补充高度，iframe 与外层画布容纳完整内容。
- [x] HTML 版本行与预览分配剩余高度。
- [x] 实际文档第1/15页、长文档、边距、动态内容、尺寸切换与流式更新验证。
- [x] 原生亮暗、窄窗证据与受影响包检查。

## 复现与修复对照

使用用户实际的53,017字节、15页HTML，只在本机读取；不修改原件、不提交内容或原件截图。该文件采用固定1280×720舞台、grid居中、transform缩放及overflow:hidden。800×420外层中，修复前iframe高624，舞台范围48–672，底部48像素无法访问。修复后iframe高720，舞台范围0–720；外层clientHeight378、scrollHeight436，滚动到底后画布底部与视口底部均为420。

布局桥的srcDoc与宿主URL入口同时更新。浏览器实际报告通过End键到第15页，来源表、末尾说明和页码均可访问。默认body边距、100%/100vh高度、80段长页、正文动态从900增长到1500高度分别复验，每次跨两组60帧采样尺寸保持一致；长页与动态页分别形成3119和1531的可滚动高度。不同消息来源被拒收，Infinity高度回落为0，超大高度受上限约束，旧宽度消息仍被接受。

带版本行的真实InlineFilePreview中，预览视口底部与正文分配区底部均为491，clientHeight341、scrollHeight449。原始尺寸在浏览器形成1280宽、720高的双向滚动内容；适宽恢复后可再次滚到底。

## macOS完整桌面会话验收

本次源码构建SHA为`50a93d74d`。从本worktree运行prepare-bundle构建App、host与发行插件目录，再以独立Rust target启动原生Tauri/WKWebView壳。使用隔离TOPOS_HOME、本地模型端点和公开控制面建立模型、工作区与会话，经过真实发送入口调用两次产物交付，形成改前/改后版本；后台按实际发行清单启动，没有放宽校验或修改用户安装的应用。

公开截图使用复现同样固定舞台布局的通用15页HTML，未包含用户报告正文。持续输出期间展开内嵌预览，随后检查改前/改后、适宽和原始尺寸的底部滚动；键盘End到第15页。记录如下：

- [暗色首页面底部](assets/native-dark-bottom-50a93d74d.png)
- [暗色第15页底部](assets/native-dark-last-page-50a93d74d.png)
- [亮色首页面底部](assets/native-light-bottom-50a93d74d.png)
- [亮色侧栏完整页面](assets/native-light-sidebar-50a93d74d.png)
- [真实756pt窄窗口底部](assets/native-narrow-bottom-50a93d74d.png)
- [窄窗原始尺寸底部](assets/native-original-bottom-50a93d74d.png)

另建真实桌面会话加载原始报告；窄窗适宽滚到底可看到封面三列的完整说明与1/15页码，End后可看到第15页来源表、复核说明及末尾页脚。原件截图仅保留本机临时目录，不作为对外附件。

## 验证记录

- `pnpm --filter '@topos/host^...' build`：成功。
- `pnpm --filter @topos/host exec vitest run test/html-preview.test.ts`：2/2通过，沙箱与脚本安全策略保持。
- UI typecheck、改动TS/TSX的ESLint及git diff --check：通过。
- `node packages/topos-desktop/scripts/prepare-bundle.mjs`：成功，原生壳启动、真实发布与预览路径已跑通。
- `pnpm verify:affected`：成功并写入受影响测试回执（2026-12-05本轮执行）。
- Sumi推送档检查与独立评审由本轮最终运行记录提供，任务勾选不替代当前HEAD回执。

## 验收限制

本轮设备为macOS/WKWebView，未运行Windows设备。原始尺寸的横向滚动已在Chromium真实组件验证；macOS原生已验证纵向底部，未以原生横向手势形成单独证据。没有新增颜色、产品文案或动画，沿用既有主题、焦点和减少动态效果行为。

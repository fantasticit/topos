# 任务

- [x] 用户确认范围，定位根因。
- [x] 实现前归档 S01 初稿及规格。
- [x] 调整输入栏 CSS：仅增加 width: auto 和 padding-inline: 8px。
- [x] Prettier、ESLint、Impeccable 检测及 Sumi delta 通过；浏览器布局及菜单验证见下文。
- [x] 当前源码亮、暗及 640px 窄窗原生证据，见下文。

## 实现验收（浏览器夹具，非原生）

- 1280px / full：短名称 110×32px（改前 210px 宽），左右内边距 8px，相邻发送按钮间距 8px。
- 920px、760px / icons 与 600px / tight：90×32px，沿用紧凑间距 2px。
- 400px / wrapped：模型按钮仍可见且高度不变。
- 长模型名称：上限 210px，省略生效；菜单打开、Escape 关闭回焦通过。
- 亮色与暗色夹具截图：[亮色](assets/browser-light.png)、[暗色窄窗](assets/browser-narrow-dark.png)。
- 初次 Sumi delta：r20261205072944452-781a2d 通过；当时 runtime 所需回执尚未生成，后续结果见下文。
- 初次仅完成夹具验证；随后从本工作区按拓扑重建宿主与全部发行插件闭包，解决了缺少构建产物的环境前置。

## 最终原生验收

- 界面源码提交：`fff97e8dc`。原生 Tauri / WKWebView，独立测试数据，无浏览器夹具或模拟宿主。
- 原生壳与运行时最初在变基前 `7edd61857` 构建；本任务从未修改 Rust、宿主或插件源码。变基至最新 `origin/main`（`666e7a665`）后，原生窗口通过本工作区 Vite 加载 `fff97e8dc` 界面源码，并重新拍摄亮暗与窄窗截图；这三张均非重命名旧截图。窄窗仅以临时 Tauri 配置把初始窗口设为 640×700；宽窗为 1280×800。
- 本机使用 SDKROOT=MacOSX26.5.sdk。临时 `.app` 仅用于本机 UI 操作与截图，使用重建的宿主和插件目录，不交付安装包、不覆盖已安装版本。
- [暗色宽窗](assets/live-dark-fff97e8dc.png)、[亮色宽窗](assets/live-light-fff97e8dc.png)、[亮色窄窗及长名称](assets/live-narrow-fff97e8dc.png)。截图保留原生窗口圆角与系统窗口共享控件；均为原始截图。
- 原生取证发现通用按钮样式覆盖局部约束；提高局部选择器优先级后，在移除诊断样式的 WKWebView 中复核：640px 视口、按钮宽 210px、高 32px、左右 padding 8px、名称 ellipsis 生效。窄窗无左右控件相互覆盖。
- 模型菜单点击打开 → Escape 关闭回焦 → Tab → Return 打开独立上下文用量面板，实际原生操作通过。空配置状态也已查看，未运行模型任务或宣称模型任务通过。
- `pnpm verify:affected` 首轮：47 个文件、229 条插件边界用例与应用类型检查通过。最终 HEAD 回执和 runtime 评审在推送前刷新。

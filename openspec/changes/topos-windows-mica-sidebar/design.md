# 设计：Windows 11 侧栏接 Mica

> **2026-10-29 状态：本 change 未交付，已被 #348（`topos-windows-material-plugin-return`）取代。**
> 本分支开发期间 `main` 合入了 #348，以另一套实现给 Windows 装原生材质（Windows 11 DWM 系统背景、
> Windows 10 Acrylic、静态透明窗口，侧栏着色沿用既有的 `--glass-sidebar-*`）。合流时壳侧与网页侧都以
> #348 为准，本 change 的 Mica 壳实现与「标题栏、侧栏不铺底」的样式均已撤回；下面的初稿、场景与设计
> 只作过程记录，**不描述现行行为**。仍然生效的只有 `topos-windows-titlebar-surface`（实色档标题栏与侧栏同底）。

裁决来源：用户 2026-10-29「修暗色 bug，并在 Win11 上接 Mica；Win10 保持实色（不用 Acrylic）」。
本文取代 `topos-theme-system/design.md:19`「Windows 默认实色」中 Windows 11 那部分，理由见 `proposal.md`。
实色档的标题栏同层修复见 `topos-windows-titlebar-surface`（本 change 的 WM-01b 以它为前提）。

## UX 初稿（WM-01，v1，2026-10-29，状态：初稿，待用户确认）

设计源：[windows-mica-sidebar-v1.html](assets/windows-mica-sidebar-v1.html)。产品表面全部读真实
`tokens.css`，由无头 Chromium 以 `?scheme=light|dark` 渲染；**「桌面壁纸」与 Mica 是模拟的操作系统层**，
用字面量与 `backdrop-filter` 近似，只用来说明「侧栏透出的是系统材质」，真实观感以待做的 Windows 11 真机截图为准。

![WM-01 亮色初稿](assets/windows-mica-sidebar-v1-light.png)

![WM-01 暗色初稿](assets/windows-mica-sidebar-v1-dark.png)

- WM-01a：Windows 11，Mica 安装成功。标题栏与侧栏不铺底，正文工作面实色；「降低侧栏透明度」可用。
- WM-01b：Windows 10，或 Windows 11 上 Mica 安装失败。与 `topos-windows-titlebar-surface` 修复后的实色档一致；开关禁用并显示既有原因文案。
- WM-01c：Windows 11 + 用户开启「降低侧栏透明度」，或系统高对比度 / 强制色 / `prefers-reduced-transparency`。标题栏与侧栏一起回实色。

## 交互约定

- 入口：无新入口；设置「外观」页既有的「降低侧栏透明度」开关随能力位自动可用（设置页仍不推断平台）。
- 主题：浅色 / 深色 / 跟随系统切换时，壳在设置原生主题之后按同一偏好重设 Mica 明暗（跟随系统时交给系统）。
- 加载：能力位查询期间（`data-translucency=pending`）网页按实色绘制，不会先透后实。
- 失败：Mica 安装失败 → 网页层回实色、能力位 false → 走 WM-01b，不出现透明窗口；不提示错误（用户没有可做的事）。
- 窄窗口：侧栏收起后标题栏仍露出 Mica，正文工作面与它之间仍是正文框线。

## 降级必须是实色（关键约束）

透明窗口在没有背景材质时会把桌面直接露出来。为此**透明与否不写死在配置里**：

1. `tauri.windows.conf.json` 的主窗口保持 `transparent: false` 与实色 `backgroundColor`，只多一项 `create: false`；
   壳在 `setup` 里用同一份配置 `WebviewWindowBuilder::from_config` 建窗，仅当 `windows_backdrop_for_build(build)`
   判为 Mica 时才 `.transparent(true)`。**Windows 10 的窗口与现在逐字段相同**，根本不是透明窗口。
2. Windows 11 上若 `apply_mica` 失败：把网页层背景设回配置里的实色（强制不透明），能力位报 false。
   WebView2 铺满客户区，所以窗口呈实色。
3. 纯函数（`window_material.rs`，平台无关，`cargo test` 覆盖）：build 阈值 22000；「需要透明窗口」与「选择 Mica」
   恒等；回退色强制 alpha = 255；主题偏好 → Mica 明暗参数。

已知口子（无法在本机验证，见 tasks）：

- `window-vibrancy::apply_mica` 吞掉了 `DwmSetWindowAttribute` 的 HRESULT，build ≥ 22000 就返回 Ok；
  所以「Mica 安装成功」实际只等于「系统版本支持」。驱动或策略导致 DWM 不画 Mica 时，能力位仍为 true。
- Windows 11 透明窗口在 WebView2 就绪前、缩放边缘的瞬时露底表现未真机验证。
- WebView2 是否把系统「透明效果」开关映射为 `prefers-reduced-transparency` 未验证；系统关闭透明效果时 Mica 自身会退为实色。

## 前端档值

- Windows 不消费 `--glass-sidebar-*`（那三档是按 macOS Sidebar 材质调的）。Mica 已按明暗压色，再叠 40% / 50%
  填充与蓝紫渐变会把壁纸色压脏；Windows 11 自带应用的导航窗格也是直接露出 Mica。所以 Windows 档 = 不叠加：
  标题栏与侧栏写在**同一条规则**里，`background: transparent`。若真机比对后觉得过淡，再在这一条上加填充，不另开第二处。
- 降低透明度 / 高对比度 / 强制色：同样一条规则让两者一起回 `hsl(var(--sidebar-surface))`。
- macOS 的材质规则一字不改；Windows 规则全部挂在 `html[data-platform='windows'][data-titlebar='overlay']` 下。

## 验收映射

| 屏           | 行为场景                                                                 | 用例                                                                                              |
| ------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| WM-01a 亮/暗 | Windows + 原生材质：标题栏、侧栏与文档根三者计算背景相等（都不遮挡材质） | `shell-layout-preview.browser.test.ts`                                                            |
| WM-01c       | 降低透明度时标题栏与侧栏一起回到实色档的同一底色                         | 同上                                                                                              |
| —            | Windows 材质规则不泄漏到 macOS 原生材质                                  | 同上                                                                                              |
| WM-01b       | Win10 / 失败路径：不透明建窗、回退色不透明、build 阈值                   | `src-tauri/src/window_material.rs` 单元测试；`window-background.test.ts`；`window-chrome.test.ts` |
| —            | 主题切换后 Mica 明暗跟随                                                 | 纯函数单元测试；实际重绘**只做了类型检查**                                                        |

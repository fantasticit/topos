# Windows 标题栏与侧栏同一层窗口底

## 为什么

用户报告「Windows 侧边栏与 macOS 不一致」。只读诊断（2026-10-29，基于 `6556e4e83`）在透明材质之外查出一处
真实缺陷：Windows 分支注释写明「标题栏与侧栏属于同一层无边界窗口底」（`layout.module.css` 的 Windows 段），
但标题栏底色仍是通用的 `hsl(var(--background) / 0.94)`，侧栏是 `hsl(var(--sidebar-surface))`。亮色档两者
同为 `--background`，肉眼一致；**暗色档 `--background` 是纯黑、`--sidebar-surface` 是 `--card`（11% 灰）**，
顶部 36px 成了一条近纯黑带。`topos-desktop-shell-layout` 只留有 Windows 亮色实现截图，暗色从未验收。

## 改什么

- Windows（`data-platform='windows'` + `data-titlebar='overlay'`）分支给第一层标题栏补上与侧栏同源的
  `hsl(var(--sidebar-surface))`。macOS、Linux 与浏览器不变。
- 结构、高度、拖动命中区、窗控、正文框线一律不变。

## 不改什么

- 透明材质（Windows 11 Mica）另立 `topos-windows-mica-sidebar`，本 change 只修实色档的同层关系。

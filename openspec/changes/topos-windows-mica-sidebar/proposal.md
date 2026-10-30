# Windows 11 侧栏接 Mica

> **2026-10-29 状态：本 change 未交付，已被 #348（`topos-windows-material-plugin-return`）取代。**
> 本分支开发期间 `main` 合入了 #348，以另一套实现给 Windows 装原生材质（Windows 11 DWM 系统背景、
> Windows 10 Acrylic、静态透明窗口，侧栏着色沿用既有的 `--glass-sidebar-*`）。合流时壳侧与网页侧都以
> #348 为准，本 change 的 Mica 壳实现与「标题栏、侧栏不铺底」的样式均已撤回；下面的初稿、场景与设计
> 只作过程记录，**不描述现行行为**。仍然生效的只有 `topos-windows-titlebar-surface`（实色档标题栏与侧栏同底）。

## 为什么

用户报告 Windows 侧栏与 macOS 不一致：macOS 侧栏透出系统材质，Windows 一律实色。这是
`topos-theme-system/design.md`「Windows、Linux 和浏览器默认实色」的结论，但那份裁决只给结论、没有理由，
全仓也没有评估过 Mica / Acrylic 的记录。

**用户 2026-10-29 裁决：Windows 11 接 Mica；Windows 10 保持实色，不用 Acrylic。**

## 取代关系

本 change **取代 `openspec/changes/topos-theme-system/design.md` 第 19 行「Windows、Linux 和浏览器默认实色」
中关于 Windows 11 的那部分**。Windows 10、Linux 与浏览器仍按原裁决默认实色；macOS 的 Sidebar 材质、能力位
协议（`native_material_status` → `data-translucency`）、设置页不自行推断平台这几条均不变。

理由：

1. Mica 是 Windows 11 为「应用底层 / 导航窗格」设计的材质，静态采样壁纸、开销低，语义上对应 macOS 的
   `NSVisualEffectMaterial::Sidebar`。
2. Acrylic / Blur 在 Windows 10 1903+ 与 Windows 11 22000 上拖动、缩放窗口会卡顿（`window-vibrancy` 文档自述），
   所以 Windows 10 不接，宁可实色。
3. 前端透明分支本来只认能力位、不认平台；Windows 拿不到透明的唯一原因是壳恒报 false。改壳即可，设置页的
   「降低侧栏透明度」开关会随能力位自动解禁。

## 改什么

- 壳：Windows 主窗口改由代码按系统 build 创建——build ≥ 22000 才建透明窗口并安装 Mica，否则以不透明窗口创建
  （与现在逐字段相同）；Mica 安装失败时网页层回实色并报 false；主题切换时 Mica 明暗随之更新。
- 界面：Windows + 原生材质时，标题栏与侧栏都不铺底、直接露出 Mica；不套 macOS 的渐变与填充；降低透明度 /
  高对比度 / 强制色时两者一起回实色。正文工作面始终实色。

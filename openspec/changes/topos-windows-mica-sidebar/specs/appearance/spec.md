# Windows 11 侧栏材质

设计初稿：2026-10-29，WM-01 v1，状态「初稿」，源文件 `../../assets/windows-mica-sidebar-v1.html`。
本规格取代 `topos-theme-system/specs/appearance/spec.md` 中「Windows 默认实色」对 Windows 11 的适用部分（用户 2026-10-29 裁决）。

![WM-01 亮色](../../assets/windows-mica-sidebar-v1-light.png)
![WM-01 暗色](../../assets/windows-mica-sidebar-v1-dark.png)

## 场景

1. Windows 11（build ≥ 22000）上，桌面壳安装 Mica 成功后才向网页声明原生材质可用；此时标题栏与侧栏都不铺底，露出 Mica，正文工作面保持实色。
2. Windows 10 不使用任何透明材质（包括 Acrylic），主窗口按不透明方式创建，侧栏与标题栏为同一实色窗口底；设置页的「降低侧栏透明度」禁用并说明原因。
3. Windows 11 上 Mica 安装失败时，窗口网页层回到实色，能力位为不可用，表现同场景 2；任何情况下都不出现透明窗口。
4. 浅色、深色、跟随系统切换时，Mica 的明暗跟随同一偏好。
5. 用户开启「降低侧栏透明度」，或系统为降低透明度、高对比度、强制色时，标题栏与侧栏一起回到实色。
6. macOS 的侧栏材质与表现不变；Linux 与浏览器仍为实色。

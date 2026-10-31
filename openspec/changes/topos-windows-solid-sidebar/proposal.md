# Windows 恢复侧栏实色

## 为什么

**用户裁决（2026-10-30）：「Windows 恢复侧边栏实体背景色」。** 范围是 Windows 全系——Windows 11 与
Windows 10 都恢复实色；macOS 保持透明，不变。这推翻了此前「Windows 10 也要和 macOS 一样有透明度」的要求。

## 推翻了哪条裁决

1. `topos-windows-material-plugin-return`（#348）`specs/desktop-ui/spec.md` 场景 S1 原文：

   > Windows 版本在系统支持原生材质且安装成功时，侧栏应呈受控透明效果，正文保持可读的实底。

   以及同 change `design.md`「实现与验证记录」S1：

   > Windows 窗口改用透明背景。Windows 11 优先请求 DWM Acrylic 背景并回读属性，旧系统回退到 Acrylic 接口并检查返回值。

   **整条 S1 作废**：Windows 不再请求任何系统材质，主窗口不再以透明方式创建。S2 / S3（设置弹窗插件栏目保留）不受影响。

2. `topos-theme-system/design.md` 的 2026-10-29 更新注：

   > 上句「Windows 默认实色」已被 #348（`topos-windows-material-plugin-return`）取代：Windows 11 装 DWM 系统背景、Windows 10 装 Acrylic……

   作废；该处原句「Windows、Linux 和浏览器默认实色」对 Windows 重新生效。

3. `topos-theme-system/design.md` 的 TS-04「无原生材质时的禁用状态补充初稿 v2」：无材质时「降低侧栏透明度」
   显示为禁用开关加一句原因。本 change 改为**整行不出现**（理由见 design「设置项」）。

仍然生效、本 change 依赖的：`topos-windows-titlebar-surface`（凡侧栏为实色时，标题栏与侧栏同底）。

## 改什么

- 壳：Windows 主窗口配置回到不透明（`transparent: false`、实色 `backgroundColor`）；`install_native_material`
  先经一个平台无关的纯函数判定侧栏是否用原生材质，Windows 判为实色，**不调用任何材质 API**，能力位报 false。
  `native-material-windows.rs` 的实现保留，回退只需改判定函数一格与 Windows 窗口配置两格。
- 设置「外观」：「降低侧栏透明度」只在能力位为真时出现。
- 网页侧样式不改：前端只认能力位，能力位为 false 时自然走实色档与 WT-01 的同底规则。
- 壳（用户 2026-10-30 裁决 2，确认初稿时追加）：Windows 主窗口改由壳建，建窗前读宿主 `desktop/config.json` 的外观偏好
  （跟随系统时读系统外观），按亮 / 暗两档 `--background` 设窗口底色，消掉暗色档启动时那一帧浅色。见 design「暗色启动白闪（裁决 2）」。

## 不改什么

- macOS 的 Sidebar 材质、窗口配置与网页侧透明样式。
- Linux 与浏览器（本来就是实色）。Linux 的建窗底色仍是定值亮色（同一机制可复用，见 design，不在本次范围）。
- `layout.module.css` 中按能力位写的 Windows 原生材质档规则（保留作回退路径，不按平台分支）。

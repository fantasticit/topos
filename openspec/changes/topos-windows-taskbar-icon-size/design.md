# Windows 任务栏图标尺寸设计

## 根因

`src-tauri/src/lib.rs` 创建主窗口时没有提供窗口级图标，Tauri 因而把 `bundle.icon` 中的 `icon.ico` 同时用作 Windows 窗口图标。ICO 的 16/24/32/48/64/256 六档齐全，问题不是缺少 DPI 层级，而是资产用途混用：打包图标的圆角底板约占 32px 图层的 27×27px，品牌标志还要在底板内部再次内缩；任务栏最终显示的是一枚完整 App Icon，而不是为小尺寸槽位优化的品牌标志。

## 修改前初稿 · v1 · 2026-09-29

模式：Operate。保持既有小搭几何标志、品牌蓝、薄荷星形和橙色指针，不重画品牌。Windows 主窗口改用透明底、裁切到有效墨迹框的专用任务栏图标；32px 槽位中有效标志目标约 29×26px。亮色任务栏使用既有深蓝品牌标志，暗色任务栏使用既有高对比亮蓝变体；窗口随系统主题切换两份资产。打包 App Icon 保持原样，避免把任务栏修复扩散到安装器、快捷方式和其它平台。

亮色任务栏：

![Windows 任务栏图标亮色初稿](assets/taskbar-icon-light.png)

暗色任务栏：

![Windows 任务栏图标暗色初稿](assets/taskbar-icon-dark.png)

可编辑源：[任务栏图标对照稿](assets/taskbar-icon-preview.html)

## 行为与边界

- 只在 Windows 为 `main` 窗口设置专用图标；macOS 与 Linux 不执行这条路径。
- 任务栏必须走 Win32 `WM_SETICON` 的 `ICON_BIG` 槽位。Tauri 的 `Window::set_icon` 只设置标题栏 `ICON_SMALL`，不能用于本 change。
- 主窗口创建时读取系统主题选择亮色或暗色资产；收到 Windows `ThemeChanged` 时同步更新，不能让暗色任务栏继续使用低对比深蓝标志。
- 独立桌宠窗口跳过任务栏，不需要另设窗口图标。
- 系统托盘继续使用既有默认图标；本 change 不修改托盘图标。
- `icon.ico`、安装器图标和 macOS `icon.icns` 保持不变。
- 图标没有交互和运动，不新增文案、焦点或减少动态效果分支。

## 验收

- 两份任务栏专用 PNG 均为透明 RGBA，品牌墨迹不被裁切；32px 等比预览中有效墨迹宽度至少 28px。
- Windows 主窗口通过 `ICON_BIG` 明确设置该图标，不能继续只依赖默认打包图标，也不能误用标题栏小图标 API。
- Windows 系统主题切换后，主窗口图标同步切换到对应对比度版本。
- 非 Windows 编译路径不加载或设置专用任务栏图标。
- Windows x64 交叉编译产出的主程序仍为 PE32+ GUI，可正常进入免安装包。

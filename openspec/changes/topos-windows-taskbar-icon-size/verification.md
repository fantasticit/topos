# 验证记录

## 根因与回归保护

- Windows 任务栏此前复用安装包 `icon.ico`。该资源是带圆角底板和内边距的完整应用图标，进入 32px 任务栏槽位后，品牌图形被二次缩小。
- 新增 64px 亮、暗主题专用任务栏资源；高不透明度像素的有效宽度均不小于 56px。
- 回归测试覆盖尺寸、透明边距、有效墨迹宽度、亮暗资源差异、预乘 BGRA、DWORD 对齐的 1bpp AND mask、`ICON_BIG` 消息参数，以及只响应主窗口主题变化的路由。
- 第一轮独立审查发现误用了只设置标题栏 `ICON_SMALL` 的 Tauri `Window::set_icon`。实现已改为 Win32 `WM_SETICON + ICON_BIG`。
- 第二轮独立审查发现 `CreateIcon` 的 AND mask 不符合 1bpp 位图契约，且源码字符串断言区分力不足。最终实现改为官方建议的 `CreateDIBSection + CreateIconIndirect` 路径，并把断言下沉到可执行的 Rust 编码与消息参数层。
- 变异检验把暗色主题映射临时改回亮色资源，目标测试红 1 条；把任务栏槽位从 `ICON_BIG` 改回 `ICON_SMALL` 数值，目标测试红 1 条；两处均逐字节恢复后重新转绿。

## 代码验证

- `pnpm --filter topos-desktop run lint`
- `pnpm --filter topos-desktop run typecheck`
- `SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk pnpm --filter topos-desktop run test`
  - Vitest：16 个文件、138 条测试通过。
  - Rust：95 条通过、2 条忽略、0 条失败。

## Windows x64 交叉编译

命令：

```text
SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk \
RC=/private/tmp/topos-packaging-tools/LLVM-23.1.1-macOS-ARM64/bin/llvm-rc \
TOPOS_TARGET_TRIPLE=x86_64-pc-windows-msvc \
TOPOS_NODE_BINARY=/private/tmp/topos-packaging-tools/node-win/node-v22.17.0-win-x64/node.exe \
TOPOS_NODE_VERSION=v22.17.0 \
pnpm exec tauri build --target x86_64-pc-windows-msvc --runner cargo-xwin --no-bundle
```

结果：构建退出码为 0。交叉编译先后发现并修正了仅在 Windows 条件分支暴露的 `Theme` 默认值、`Window` 类型问题；两轮独立审查后改用真正的 `ICON_BIG` 路径与合规的 alpha HICON 构造，并再次完成目标平台编译。

原生文件校验：

- `小搭.exe`：PE32+ GUI x86-64。
- `topos-host.exe`：PE32+ console x86-64。
- `koffi.node`：PE32+ DLL x86-64。
- `sidecar.json`：`x86_64-pc-windows-msvc`、Node `v22.17.0`。

## 免安装包

- 文件：`小搭-0.0.1-windows-x64-portable.zip`
- 大小：643,578,240 字节。
- SHA-256：`3508447BBC715D33E6A4298950B3F5827FD9FD764C51D61FB78852D0D9AAE4FB`
- 精确清单：16,797 个文件，与打包输入一致。
- ZIP CRC、UTF-8 中文文件名、macOS 元数据排除检查均通过。

## 验收边界

交叉编译与静态结构验证不能替代真实 Windows 任务栏的视觉验收。免安装包供 Windows 设备复测；PR 不把未执行的真机截图验收表述为已通过。

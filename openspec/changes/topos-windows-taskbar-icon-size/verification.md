# 验证记录

## 根因与回归保护

- Windows 任务栏此前复用安装包 `icon.ico`。该资源是带圆角底板和内边距的完整应用图标，进入 32px 任务栏槽位后，品牌图形被二次缩小。
- 新增 64px 亮、暗主题专用任务栏资源。用户复测后发现 v1 构图贴边：最外层墨迹宽 59px，左侧仅 1px、底部仅 4px 透明区；32px 重采样后呈现被截断的观感。v2 改为完整缩放品牌源图，最外层墨迹为 46×44px，四边安全区分别为 10、12、8、8px。
- 回归测试覆盖尺寸、至少 4px 的透明安全区、折算到 32px 后 22–24px 的完整有效墨迹宽度、亮暗资源差异、预乘 BGRA、DWORD 对齐的 1bpp AND mask、`ICON_BIG` 消息参数，以及只响应主窗口主题变化的路由。
- 第一轮独立审查发现误用了只设置标题栏 `ICON_SMALL` 的 Tauri `Window::set_icon`。实现已改为 Win32 `WM_SETICON + ICON_BIG`。
- 第二轮独立审查发现 `CreateIcon` 的 AND mask 不符合 1bpp 位图契约，且源码字符串断言区分力不足。最终实现改为官方建议的 `CreateDIBSection + CreateIconIndirect` 路径，并把断言下沉到可执行的 Rust 编码与消息参数层。
- 变异检验把暗色主题映射临时改回亮色资源，目标测试红 1 条；把任务栏槽位从 `ICON_BIG` 改回 `ICON_SMALL` 数值，目标测试红 1 条；两处均逐字节恢复后重新转绿。
- v2 变异检验临时换回两份 v1 PNG，安全区测试红 1 条，报告 32px 槽位完整有效墨迹宽度为 29px；逐字节恢复 v2 资源并核对 SHA-256 后，目标测试重新通过。

## 代码验证

- `pnpm --filter topos-desktop run lint`
- `pnpm --filter topos-desktop run typecheck`
- `SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk pnpm --filter topos-desktop run test`
  - Vitest：16 个文件、138 条测试通过。
  - Rust：95 条通过、2 条忽略、0 条失败。
- 用户反馈修订后重新执行全仓 `pnpm -r run lint`、`pnpm -r run typecheck` 与 `SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk pnpm -r run test`，三项退出码均为 0；桌面包仍为 Vitest 138 条、Rust 95 条通过且 2 条忽略。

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
- 大小：643,577,055 字节。
- SHA-256：`D40C8FFBE5CF9AEB8DD7A5C05EF5AE80EAD8DBD3DA7600560410535C9CE07B4A`
- 精确清单：16,797 个文件，与打包输入一致。
- ZIP CRC、UTF-8 中文文件名、macOS 元数据排除检查均通过。

## 验收边界

交叉编译与静态结构验证不能替代真实 Windows 任务栏的视觉验收。免安装包供 Windows 设备复测；PR 不把未执行的真机截图验收表述为已通过。

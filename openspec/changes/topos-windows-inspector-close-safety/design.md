# Windows 右侧工作区关闭安全区

## UX 初稿

![A1 Windows 关闭按钮安全区](assets/windows-inspector-close-safety.png)

- 屏幕：A1；版本：v1；日期：2026-09-23；状态：依据用户报告确认修复方向。
- 可编辑源：[windows-inspector-close-safety.svg](assets/windows-inspector-close-safety.svg)。
- Windows 无边框窗口右上角同时保留“关闭侧边栏”和“关闭应用”两种操作。
- 右侧工作区标题栏为原生窗控整组预留安全区，“关闭侧边栏”固定在安全区左侧，不与关闭应用按钮重叠。
- macOS、Linux 与浏览器没有 Windows 自绘窗控，不增加这段留白。

## 交互约定

- 点击“关闭侧边栏”只收起右侧工作区，并把焦点交还给对话标题中的侧栏入口。
- 点击 Windows 最右侧的关闭按钮才关闭整个应用。
- 标签较多时，标签区继续横向滚动，不得进入窗控安全区。
- 两枚按钮保持独立的悬停和键盘焦点反馈；不改变 Escape 收起侧边栏的行为。

## 验收映射

- Windows 桌面壳：两种关闭操作可同时辨认，实际命中区不相交。
- 亮色／暗色：沿用现有主题 token，不新增颜色。
- 窄窗口：安全区继续保留，标签区在剩余宽度内滚动。
- macOS／Linux／浏览器：标题栏宽度与当前实现一致。

# Windows 右侧工作区关闭安全区

## UX 初稿

![A2 Windows 右侧工作区接管窗控区域](assets/windows-inspector-close-safety.png)

- 屏幕：A2；版本：v2；日期：2026-09-23；状态：用户明确确认。
- 可编辑源：[windows-inspector-close-safety.svg](assets/windows-inspector-close-safety.svg)。
- 右侧工作区打开时直接覆盖 Windows 无边框窗口右上角区域，原生最小化、最大化、关闭三键隐藏并停止响应。
- 工作区标题栏的关闭按钮成为打开状态下右上角唯一的关闭操作；收起工作区后，原生三键恢复。
- A1 曾计划同时保留两种关闭操作。用户明确要求工作区直接盖住三键后，该方案废止。

## 交互约定

- 点击“关闭侧边栏”只收起右侧工作区，并把焦点交还给对话标题中的侧栏入口。
- 工作区存在期间，Windows 原生窗控不可见且不能接收指针事件。
- 工作区退出后，Windows 原生窗控立即恢复可见和可点击状态。
- 不改变 Escape 收起侧边栏及工作区标签横向滚动的行为。

## 验收映射

- Windows 桌面壳：打开工作区时只显示工作区关闭按钮，点击不会触发任何原生窗控动作。
- 亮色／暗色：沿用现有主题 token，不新增颜色。
- 窄窗口：工作区关闭按钮保持可见、可聚焦，标签区在剩余宽度内滚动。
- macOS／Linux／浏览器：不存在 Windows 自绘窗控时，工作区布局保持当前尺寸。

## 实现验收

![Windows 右侧工作区接管窗控区域实装](assets/implemented-windows-inspector-close-safety.png)

真实 Chromium 中打开右侧工作区并注入 Windows 原生窗控命中层后，原生窗控不可见且不接收点击；点击工作区关闭按钮只收起工作区，随后原生窗控恢复。

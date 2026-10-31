# 桌面界面规范：Windows 侧栏实色

设计初稿：WS-01 v1，2026-10-30，状态「用户已确认（2026-10-30）」，源文件 `../../assets/windows-solid-sidebar-v1.html`。
按用户 2026-10-30 裁决落图。本规格取代 `topos-windows-material-plugin-return/specs/desktop-ui/spec.md`
场景 S1（Windows 侧栏材质）。

![WS-01 亮色](../../assets/windows-solid-sidebar-v1-light.png)

![WS-01 暗色](../../assets/windows-solid-sidebar-v1-dark.png)

## 场景 WS-01a：Windows 主窗口侧栏实色

Windows 11 与 Windows 10 上，主窗口以不透明方式创建，桌面壳不申请任何系统材质，向网页报告侧栏原生材质不可用。
标题栏与侧栏同为一层实色窗口底，读同一个侧栏底 token；正文工作面保持实色，唯一框架线在正文工作面。
能力位查询期间按实色绘制，不出现先透后实。

## 场景 WS-01b：没有侧栏透明效果时不出现「降低侧栏透明度」

壳报告侧栏原生材质不可用时（Windows、Linux、浏览器，或 macOS 材质安装失败），设置「外观」栏目不出现
「降低侧栏透明度」这一行。壳报告可用时（macOS 正常），这一行可操作，行为与现在相同。

## 场景 WS-01c：macOS 不变

macOS 主窗口仍为透明窗口并安装 Sidebar 材质，侧栏透明效果、降低透明度开关与系统偏好降级均与现在相同。

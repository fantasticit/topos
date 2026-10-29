# Windows 标题栏底色

设计初稿：2026-10-29，WT-01 v1，状态「初稿」，源文件 `../../assets/windows-titlebar-surface-v1.html`。

![WT-01 亮色](../../assets/windows-titlebar-surface-v1-light.png)
![WT-01 暗色](../../assets/windows-titlebar-surface-v1-dark.png)

## 场景

1. Windows 桌面端（关闭系统装饰、自绘窗控）在亮色与暗色档下，凡侧栏为实色时——实色档，以及原生材质档下手动或按系统偏好降低透明度时——第一层标题栏与侧栏呈现为同一层窗口底：两者底色取自同一个侧栏底 token，中间不出现色带、分隔线或阴影。
2. 正文工作面仍是唯一框架边界（顶 / 左边框与左上圆角）；标题栏空白区仍可拖动窗口。
3. macOS 单层标题栏、Linux 与浏览器的标题栏表现不变。

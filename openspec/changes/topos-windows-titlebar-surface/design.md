# 设计：Windows 标题栏与侧栏同一层窗口底

## UX 初稿（WT-01，v1，2026-10-29，状态：初稿，待用户确认）

设计源：[windows-titlebar-surface-v1.html](assets/windows-titlebar-surface-v1.html)。HTML 直接加载真实
`packages/topos-app/src/shared/theme/tokens.css`，由无头 Chromium 分别以 `?scheme=light|dark` 渲染；
「修改前」照抄现行声明 `hsl(var(--background) / 0.94)`，「修改后」改读 `--sidebar-surface`。标注胶囊只属于设计稿。

![WT-01 亮色初稿](assets/windows-titlebar-surface-v1-light.png)

![WT-01 暗色初稿](assets/windows-titlebar-surface-v1-dark.png)

## 交互约定

- 入口与动作：无新入口。用户看到的是主窗口第一层（36px 窗控带）与侧栏连成一片窗口底。
- 拖动、双击最大化、窗控、全局入口位置、键盘焦点顺序全部沿用 `topos-desktop-shell-layout` 已确认的 v21。
- 状态：同层铺底覆盖**凡侧栏为实色时**：实色档（选择器以 `:not([data-translucency='native'])` 限定），以及原生材质档下手动或按系统偏好（降低透明度、高对比度、强制色彩）降低透明度时——那时侧栏退回实色，标题栏跟着退回同一个 token。原生材质档正常态下标题栏保持 `main` 上 #348（`topos-windows-material-plugin-return`）的表现，不铺不透明的侧栏底。
- 窄窗口（≤ 760px 侧栏自动收起）：标题栏仍读同一 token，收起后它与正文工作面之间的唯一边界仍是正文框线。

## 裁决

- **同源而不是同值**：标题栏直接引用 `--sidebar-surface`，而不是在暗色档再写一个与 `--card` 相等的颜色。
  `--sidebar-surface` 以后无论怎么调，两处都一起动——这正是那句「同一层窗口底」的意思。
- 只写在 Windows 分支：macOS 的标题栏本就透明叠在侧栏之上（单层）；Linux/浏览器保留原有的带底边标题栏。

## 验收映射

| 屏            | 行为场景                                               | 用例                                                                                                              |
| ------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| WT-01 亮 / 暗 | Windows 实色档下标题栏与侧栏计算背景**相等**           | `packages/topos-app/test/app/shell/shell-layout-preview.browser.test.ts`「Windows %s 标题栏与侧栏同为一层窗口底」 |
| WT-01 亮 / 暗 | 原生材质档正常态标题栏底与实色档**不同**（不铺实色带） | 同文件「Windows %s 原生材质档的标题栏不铺实色档的底」                                                             |
| WT-01 亮 / 暗 | 原生材质档降低透明度时标题栏与侧栏计算背景**相等**     | 同文件「Windows %s 原生材质档降低透明度时标题栏与侧栏同为一层窗口底」                                             |
| WT-01         | 正文框线、命中区、窗控不变                             | 同文件既有「Windows 侧栏 %s 时由主体独占框架边界」「Windows 标题栏空白区域保持可拖拽命中」                        |

用例只比较两元素计算背景是否相等，不断言具体色值（`topos/no-presentation-assertion`）。

---
name: 梅莉语音任务输入局部设计记录
description: 基于最终实现的 Operate 浮层规则，仅适用于本次变更
colors:
  foreground: 'hsl(var(--foreground))'
  secondary: 'var(--text-readable-secondary)'
  surface: 'var(--surface-overlay)'
typography:
  body:
    fontFamily: 'var(--font)'
    lineHeight: 1.65
  panel-title:
    fontSize: 'var(--fs-sm)'
    fontWeight: 600
  state-title:
    lineHeight: 1.5
  button:
    fontSize: '13px'
    fontWeight: 500
rounded:
  control: '8px'
  panel: '12px'
  button: '9999px'
spacing:
  inline: '8px'
  section: '12px'
components:
  panel:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.foreground}'
    width: 'min(340px, calc(100vw - 48px))'
    padding: '4px'
  content:
    textColor: '{colors.foreground}'
    padding: '12px'
  button:
    typography: '{typography.button}'
    rounded: '{rounded.button}'
    height: '32px'
---

# Design System: 梅莉语音任务输入

## Overview

**Creative North Star: "安静的任务工作面"**

这是最终实现的局部记录，遵循已确认的 Operate 方向：工具围绕任务正文服务，用户始终掌握审阅、回填与发送的决定权。沿用宿主中性明暗主题，不创建新品牌或全局规范。文字、状态和操作优先于装饰。

本记录的结构化附件为 `assets/design-system.json`，遵循用户清理 `.impeccable` 目录的要求，不重新创建工具目录。

本记录依据语音浮层、通用输入工具栏承载器及其 CSS，以及共享 antd 主题实现。项目根未发现 PRODUCT.md，产品约束取自现存的 `packages/topos-app/PRODUCT.md`；全局设计继续以该应用 DESIGN.md 的 R0 裁决及实际主题为准。

**Key Characteristics:**

- 中性实底，主题变量驱动。
- 紧凑纵向阅读，按钮允许换行。
- 状态用文字表达，审阅内容可直接编辑。

证据：本目录 `design.md` 保存事前规格；`assets/design-*.png` 是初稿。最终内置资源提交为 `918a198f3f9297ceab5a34c6d86f315649f4cb15`，最终原生证据为 `assets/native-final-*-918a198f3.png`，两者不得混称。记录时直接查看了最终亮色准备、暗色准备及窄窗审阅三图；其余最终流程以 `verification.md` 和最终评审回执为据。最终评审两项整改均为 resolved，不等于所有运行时门禁通过。真实麦克风、系统授权、供应商识别与 Windows 未验证。

## Colors

### Primary

主操作沿用 antd 主题的实底按钮：内置主题随明暗切换墨色与反相字色，自定义皮肤继续遵守共享主题契约。本浮层不另建强调色。

### Neutral

前景用于标题与内容；可读次要文字用于说明；浮层面色由共享语义表面提供。前置 token 保持 CSS 变量引用，避免把某次截图或某个皮肤的色值复制成新权威。

**The 主题同源 Rule.** 插件与宿主承载器使用既有语义色和 antd 映射，不以局部颜色字面量冻结明暗主题。

## Typography

正文使用宿主 `--font`，尊重用户字体及字号选择。外层浮层标题使用小号粗体，内层状态标题继承正文字号并加粗；说明用常规字重。按钮为共享主题的紧凑标签角色，不引入展示大字或装饰等宽字。

**The 状态可读 Rule.** 录音、结束录音、识别、审阅和失败通过标题或状态正文表达，不能只靠颜色或旋转图形推断。

## Layout

内容使用纵向网格，区块采用 section 间距，操作区采用 inline 间距并允许换行。外壳宽度计入视口余量；内容占满可用宽度，说明和识别结果允许长词换行。

宽窗使用输入工具栏锚定浮层。窄于或等于 720px 时，承载器改为距右边 12px、垂直居中，最高 `calc(100dvh - 24px)`，超高可滚动；这是当前浮层的适配规则，不推广为所有弹窗的定位方式。审阅区按 4–10 行自动增高，继续编辑使用原生多行输入行为。

## Elevation & Depth

沿用共享 antd Popover 的实底表面与浮起层级。局部 CSS 未声明新的阴影或模糊；不把屏幕录制指针的光晕当作界面材质。按钮共享主题显式取消默认与主按钮阴影，层级主要通过填充、边界和字重区分。

## Shapes

浮层和输入沿用共享圆角，主次按钮沿用共享胶囊外形，关闭为无底文字型图标按钮。局部不再嵌套装饰卡片；不从截图像素反推一套与主题并存的圆角数值。

## Components

### Buttons

每个阶段保持一个明确主操作：准备时开始录音，录音时停止并转写，审阅时填入任务输入框。文件选择、重新录音、取消和重试使用次级权重。禁用与 loading 由真实准备、授权同意、忙碌和提交状态决定。hover、focus 与禁用视觉直接继承 antd 及宿主主题，不新增局部模拟状态。

### Inputs / Fields

审阅内容使用 antd 多行输入，可编辑、自动增长，内容为空时回填禁用。焦点边界沿用主题。文件入口使用明确的选择按钮，授权同意使用可操作的复选框，均不以装饰图形替代原生交互语义。

### 语音浮层

外层显示能力名称和关闭，内层标题显示当前步骤。录音显示真实计时及停止、取消；识别阶段提供取消；审阅后回填原草稿并关闭。发送仍由原任务输入器执行。关闭或切换任务释放录音资源并拒收迟到结果；Escape 关闭后归还可见触发入口焦点。

**The 审阅后回填 Rule.** 回填不等于发送；浮层不新增自动发送通道。

## Do's and Don'ts

### Do:

- **Do** 沿用宿主中性明暗主题与共享 antd 控件。
- **Do** 保留状态文字、可见退路与可编辑审阅内容。
- **Do** 在窄窗检查关闭、正文和操作完整可达。

### Don't:

- **Don't** 将初稿、媒体替身或供应商替身标为真实设备和真实识别验收。
- **Don't** 将调试光标、录屏标记、一次性取消提示或验收任务内容规范化为视觉资产。
- **Don't** 将本局部记录升级为全局品牌或其他界面的布局要求。

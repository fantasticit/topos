---
name: Topos 输入区局部维护记录
description: 本次原位语音输入的主题角色、布局与交互约束
colors:
  foreground: 'hsl(var(--foreground))'
  secondary: 'var(--text-readable-secondary)'
  control: 'var(--surface-control)'
  border: 'var(--surface-border)'
  hover: 'var(--surface-row-hover)'
  action: 'hsl(var(--brand))'
  on-action: 'var(--action-foreground)'
rounded:
  pill: '999px'
  control: '8px'
---

# 输入区局部维护记录

## 范围与来源

本记录描述本次原位输入替换与语音插件界面的实际实现，不建立全应用设计标准，也不替代本 change 已批准的事前设计。
公共平台仅提供通用 action 贡献位、独占临时输入区及原输入的应用/提交机制；录音、波形、时长与转写语义由插件维护。
沿用 PRODUCT.md 对严肃可信、键盘可达、主题适配和状态可理解的要求。
验证状态具体以本 change 的 tasks.md 为准；真实麦克风、系统授权、真实供应商及 Windows 的结论必须有相应实测记录支持。

## 主题与排版

- 条面使用 `--surface-control`，边线使用 `--surface-border`，正文使用 `hsl(var(--foreground))`。
- 波形及状态文字共用 `--text-readable-secondary`；基础主题中该角色来自 `hsl(var(--subtle))`。
- 主要动作沿用 `--brand`、`--action-foreground`、`--action-hover` 与 `--action-active`；不另设语音品牌色。
- 明暗主题、自定义皮肤及壁纸可能改变实际值，维护时保留主题通道，不把内置色板快照写死进插件。
- 字体消费 `--font`，默认栈为 Inter、Noto Sans SC、PingFang SC、Microsoft YaHei、sans-serif。
- 状态使用 `--fs-xs` 且保持单行；视窗宽度不超过 480px 时使用局部字号（11px）。
- 共享按钮字号为（13px），共享几何层最终采用常规字重（400）。
- 原编辑器继续使用 `--leading-message`，本次不另设编辑器排版体系。

## 布局与形状

- 默认输入动作位于原发送动作旁；激活后临时区铺满原输入区。
- 同一插件挂载节点移入临时区，原编辑器保持挂载并隐藏，保留草稿、选区与附件。
- 录音条依次排列取消、弹性波形、单行状态、停止和主要动作；操作不可收缩，波形承担剩余空间。
- 常规间隙为（10px），内边距为（10px 12px），条采用胶囊圆角。
- 图标按钮固定为（32px）正方形并沿用圆形外观；小型文字按钮沿共享高度（28px）。
- 波形高（30px）、柱间距（4px），最多保留 64 个历史采样柱。
- 宽度不超过 720px 时隐去最旧的 32 柱；不超过 480px 时隐去最旧的 48 柱。
- 不超过 480px 时，条间隙降为（6px）、内边距为（8px）、柱间距为（2px）。
- 首次说明内容最大宽度为视窗宽度减（48px），且不超过（300px）。
- 恢复区内边距为（12px）、可换行间隙为（8px）；保留文字框采用共享控件圆角。
- 录音条自身不新增投影或模糊；原输入坞及浮层继续使用现有主题的表面、边线和层次。

## 入口与两条完成路径

默认入口为带悬停说明和独立无障碍名称的麦克风图标按钮。
首次开始前说明音频将发送至当前配置服务；未就绪时禁用开始及文件选择，并提供设置方向。
首次确认只保留在本次挂载内，不代表持久系统授权；不能录音时保留文件输入路径。

- 方形停止按钮结束录音并释放设备，转写到原输入框供编辑，不发送。
- 向上箭头为本次录音明确授权转写后发送；处理期间显式说明完成后发送的意图。
- 文件输入、达到录音上限以及失败后的重试默认只回填，不推导发送意图。
- 转写成功后组合原草稿与转写，通过原表单入口提交；原模型、权限、附件及排队规则继续生效。
- 处理中禁用主要动作；仅处理阶段显示旋转加载图标，失败或待恢复阶段改用静态箭头及文字。

## 焦点与键盘

- 激活时聚焦取消按钮；录音阶段 Tab 顺序为取消、停止、发送。
- 点击停止或发送箭头后，显式聚焦取消按钮，避免原按钮被移除或禁用后焦点丢失，保证 Escape 仍在局部输入区生效。
- Escape 取消本次操作并阻止继续冒泡；取消等非成功回填退出后回焦麦克风。
- 宿主移动同一动作挂载节点前记录其内部焦点；移动至可见承载区后用 `focus({ preventScroll: true })` 恢复，保证退出临时区时麦克风焦点不因节点移动丢失。
- 成功回填由原编辑器恢复插入末尾焦点。
- 控件使用独立无障碍名称与悬停说明；录音时长使用 timer，其他状态使用 status，恢复错误使用 alert。
- 共享普通按钮使用辅助文字色的（2px）内描边与悬停背景表达键盘焦点。
- 共享主要按钮使用基于背景色的内描边；焦点不改变盒模型，输入类控件沿用主题焦点边线。

## 动态效果

波形来自实际输入流 RMS，约（80ms）采样一次；没有采样能力时显示静态基线，不连接扬声器。
处理图标使用（1.2s）线性旋转。
系统 `prefers-reduced-motion: reduce` 与公开外观通道同步的 `[data-motion='reduce']` 均停止旋转，并将波形柱最大高度限制为（2px）静态点线。
减少动态效果时仍保留 RMS 数据采样与时长；不要把视觉静态表述为停止采集。
按钮共享层只过渡颜色、背景、边线与透明度；减少动态效果时停用过渡。

## 取消与失败恢复

- 失败保留本次音频与原草稿；有转写文字时提供只读文本供选择复制，高度自动限制为 2–6 行。
- 可重试时只转写回输入框；保留返回原草稿与文件选择，不恢复隐藏的延迟自动发送。
- 没有识别结果时不创建空任务；草稿或附件版本失配时不强行覆盖，保留可复制内容。
- 取消、作用域切换、不可见及卸载撤销尚未提交的意图并拒收迟到结果。
- 已提交任务仍沿原任务停止机制处理，关闭录音条不能表示撤回任务。

## 代码与设计依据

- 插件：`packages/topos-plugin-voice-input/src/surface/` 中的 `VoiceComposerInput.tsx`、`voice-input.css`、`use-voice-composer.ts`、`voice-composer-lifecycle.ts`、`use-audio-level.ts`、`transcription-flow.ts`。
- 共享控件：`packages/topos-ui/src/shared/theme/` 中的 `tokens.css`、`design-language.css`、`button-geometry.css`、`antd-theme.ts`。
- 宿主输入区：`packages/topos-app/src/features/conversation/ui/composer/` 中的 `app-composer.module.css`、`composer-editor.module.css`、`composer-toolbar-context.tsx`。
- 主题来源：`packages/topos-app/src/shared/theme/` 中的 `tokens.css`、`palette.generated.css`、`wallpaper-surfaces.css`。
- 设计与验收：本 change 的 `design.md`、`implementation.md`、`tasks.md` 及 `packages/topos-app/PRODUCT.md`。

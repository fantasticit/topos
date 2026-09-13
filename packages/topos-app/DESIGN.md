---
name: 象外 Topos
description: 通用 agent 运行时的个人桌面工作平台
colors:
  background: 'hsl(0 0% 95%)'
  foreground: 'hsl(0 0% 12%)'
  card: 'hsl(0 0% 100%)'
  muted: 'hsl(0 0% 90%)'
  border: 'hsl(0 0% 92%)'
  accent: 'hsl(0 0% 12%)'
  tone-slate: 'hsl(220 9% 42%)'
  tone-blue: 'hsl(213 85% 40%)'
  tone-violet: 'hsl(265 60% 50%)'
  tone-teal: 'hsl(178 70% 30%)'
  tone-amber: 'hsl(32 90% 36%)'
  tone-green: 'hsl(152 65% 30%)'
  tone-rose: 'hsl(348 75% 45%)'
  tone-cyan: 'hsl(199 85% 33%)'
  tone-indigo: 'hsl(232 62% 48%)'
  danger: 'hsl(4 74% 52%)'
  background-dark: 'hsl(0 0% 8%)'
  foreground-dark: 'hsl(0 0% 96%)'
  card-dark: 'hsl(0 0% 11%)'
  border-dark: 'hsl(0 0% 18%)'
typography:
  body:
    fontFamily: 'ui-sans-serif, system-ui, sans-serif'
    fontSize: '1.0667rem'
    lineHeight: 1.6
  mono:
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace'
    fontSize: '0.8667rem'
  heading:
    fontFamily: 'ui-sans-serif, system-ui, sans-serif'
    fontSize: '1.6rem'
    fontWeight: 600
    lineHeight: 1.4
  caption:
    fontFamily: 'ui-sans-serif, system-ui, sans-serif'
    fontSize: '0.8rem'
    lineHeight: 1.5
rounded:
  chip: '6px'
  control: '8px'
  card: '12px'
  panel: '14px'
  modal: '16px'
  pill: '999px'
spacing:
  card-content: '8px'
  card-section: '12px'
  card: '16px'
  panel: '24px'
components:
  card:
    backgroundColor: '{colors.card}'
    borderColor: '{colors.border}'
    rounded: '{rounded.card}'
    padding: '16px'
  modal:
    backgroundColor: '{colors.card}'
    rounded: '{rounded.modal}'
    maxHeight: 'calc(100vh - 96px)'
  list-row:
    borderTopColor: '{colors.border}'
    padding: '12px 16px'
---

# 视觉世界

象外是研发工作者每天开着的桌面工具，不是一次性访问的页面。设计据此取舍：**信息密度可以高，层级必须清楚**；表达让位于扫读效率，品牌落在细节的精确度上，而不是装饰。

界面是无彩底 + 单点着色：整屏用中性灰阶承载结构，颜色只在**需要一眼答出的那一处**出现（当前在用的模型、运行中的状态、需要判断的节点）。九档 `tone-*` 是语义色板，不是调色盘——同一个语义在任何界面里用同一档。

## 色彩

底色三层：`background`（窗口底）→ `card`（内容面）→ `muted`（内嵌容器）。亮暗两套通过同名 token 覆盖，组件一律写 `hsl(var(--token))`，**不写颜色字面量**——这条由 `topos/no-presentation-assertion` 与代码审查共同守着。

`tone-*` 九档各有固定语义：blue 表示进行中、green 表示成功或当前生效、amber 表示需要注意但不是错误、rose 与 `danger` 表示失败或不可逆操作。**危险色不常驻**：删除类操作平时与同伴同权重，指向时才变红，真正的闸在点击后的确认。

## 排版

单一无衬线家族（系统 UI 栈），等宽只用于标识符、路径、模型 ID 这类需要逐字符辨认的内容——**不作为"技术感"的装饰**。

字号是一条 9 档的比例尺（`--fs-2xs` 到 `--fs-3xl`），相邻两档差距足够看出层级又不跳跃。正文行高 1.6，标题 1.4。

## 间距与圆角

间距按容器层级取值：内容间 8px、区块间 12px、卡片内 16px、面板 24px。圆角同样按层级递增：芯片 6px → 控件 8px → 卡片 12px → 面板 14px → 弹窗 16px，胶囊形只给小控件。

**卡片不嵌套。** 一层边界表达一层归属；同一族的东西用分隔线排成行，边界交给外层那一张卡。嵌套的两圈描边会让两套边界争同一段注意力，而真实层级只有一层。

## 工作台空间节奏

应用壳采用“导航架 + 工作纸”的稳定分区。侧栏是略有明度差的中性表面，正文是安静画布，输入区是常驻工作面中唯一需要完整轮廓的容器；不得用大面积主色、重复边框或常驻阴影同时强调三者。

起始页使用左对齐任务路径：主标题、说明、错误提示与输入区共享同一条阅读轴。主标题自身承担页面入口语义，不额外叠加重复眉题。内容整体略高于几何中心，相关元素紧密成组，不同阶段使用 32–64px 留白。对话正文与输入区共享同一工作宽度，上限 920px；管理页沿用相同的页面边距和标题角色，但可按数据密度使用更宽内容区。

侧栏展开宽度 236px、收起宽度 64px；导航行与主要图标按钮的桌面命中高度为 40px。收起后的产品标志保持 28–30px 墨迹尺寸，不能因侧栏变窄而退成装饰点。

“新建任务”是语义上的主入口，但在常驻侧栏中使用中性强调行，不以暗色主题下的反白大色块抢过当前工作。悬停、按下、选中和键盘焦点分别可辨，焦点与状态不只靠颜色表达。

## 高度与阴影

`shadow-sm/md/lg` 三档都带偏移与柔和模糊，颜色从 `foreground` 派生，因此在暗色下自动成立。**一个元素只声明一次高度**：边框或阴影，不叠加——1px 边框套在宽柔阴影下是"幽灵卡"。

## 弹窗

弹窗**内部滚动，整体不滚**：高度不超过视口（上下各留气口，矮屏收窄），标题与操作条钉住，中间内容区是唯一滚动区。滚到中段时用滚动阴影提示"哪一边还有内容"，而不是常驻分隔线——后者只说"这里有一层"，说不出还有多少。

规则住在 `src/antd-modal.css`，全局生效，不由各个弹窗自行声明。

## 动效

统一 `160ms ease`。动效用来说明状态变化（展开、切换、进入），不用来证明界面在动。尊重 `prefers-reduced-motion`。

## 无障碍

键盘可达、焦点可见、对比度达标、支持文字缩放。**状态不能只靠颜色表达**——运行中、成功、失败在颜色之外必须有文字或形状的区分。图标按钮一律带 `aria-label`。

## 边界

- 不用 emoji 或 Unicode 字形代替图标；图标来自 lucide，统一描边与尺寸。
- 不用渐变文字、装饰性玻璃拟态、霓虹或游戏化元素。
- 不在主导航添加头像、用户名或账户菜单——产品没有账户体系。
- 面向用户的文字不出现内部标识（`team` / `work` / `subagent`），细则见 `rules/user-facing-copy.md`。

## 请求界面

审批与提问在对话流中就地决策，沿用工具行的 24px 图标列与 8px 列间距。静态细边框向网格外侧扩展，不能额外内缩图标或正文；展开内容从标题文字列起排。等待状态用标题语义色与状态文字共同表达。

问题标题与常规字重材料分层，原文强调保留；长材料使用六行预览与全文展开。单选、多选使用 Ant Design 原生选择组件，选择与提交分离；「其他回答」默认收起。主要提交操作在前，取消作为次级操作。审批的完整命令与权限范围可查看、可复制，长命令局部滚动。

同一时刻只有当前队头可以作答，底部输入区仅提供等待提示与返回入口；历史请求收成可展开的记录。亮暗主题复用同一套语义 token，430px 窗口保持纵向选项和可换行操作区。此次事前设计、用户确认与实际截图见 [审批与提问设计](../../openspec/changes/topos-approval-ask-user-redesign/design.md)。

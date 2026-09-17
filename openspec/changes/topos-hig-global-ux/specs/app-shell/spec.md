# 规格：应用壳与材质分层

## ADDED Requirements

### Requirement: 界面分成 UI 层与内容层，材质只属于 UI 层

界面必须区分两层：**UI 层**浮在内容之上提供结构，**内容层**承载工作内容。
材质（半透明表面 + 背景模糊 + 顶部高光 + 暗边）只施加在 UI 层。

#### Scenario: 侧栏与浮层接材质

- **WHEN** 渲染侧栏、下拉菜单、气泡、提示条、对话框、抽屉、输入坞或 `@` 选择面板
- **THEN** 该表面使用 `--material-surface` 作为背景、`--material-filter` 作为背景滤镜、
  `--material-shadow` 作为高度声明

#### Scenario: 内容层不接材质

- **WHEN** 渲染读区、转录正文、卡片、列表行或表格
- **THEN** 该表面使用实底（`--card` 或 `--muted`），且不施加背景模糊

#### Scenario: 不出现玻璃叠玻璃

- **WHEN** 某个元素位于已接材质的表面之上（如菜单项位于下拉菜单内）
- **THEN** 该元素不得再次施加背景模糊，只用填充与透明度表达状态

### Requirement: 侧栏材质延展到窗口边缘，读区保持连续工作纸

#### Scenario: 桌面宽度下侧栏贴边

- **WHEN** 在桌面宽度下渲染应用壳
- **THEN** 侧栏延展到窗口左、上、下边缘，读区延展到窗口右、上、下边缘
- **AND** 两者之间只有一处由材质暗边与定向投影形成的分离，不叠加常驻分隔线

#### Scenario: 侧栏背后存在可折射的光场

- **WHEN** 系统材质因 WebView 层级不可见或当前运行在浏览器预览中
- **THEN** 窗口底提供由既有语义 token 派生的中性明度梯度
- **AND** 侧栏、输入坞与浮层仍能读出顶部高光、背光暗边和定向高度

#### Scenario: 暗色档下读区仍与窗口底分得开

- **WHEN** 颜色模式为暗色
- **THEN** 窗口底为纯黑，读区表面取 `--card`，两者存在可见明度差

### Requirement: 一屏之内只有一个元素有实心底

#### Scenario: 主操作着色，其余控件不着色

- **WHEN** 一个视图里同时存在主操作与次要操作
- **THEN** 只有主操作使用实心底（`--brand`，即前景那一档），
  次要操作与图标按钮的静止态无背景、无描边，靠 hover 与焦点表达可操作性

### Requirement: 滚动边缘效果说明 UI 与内容的交界

#### Scenario: 转录内容滚到输入坞下方时溶解

- **WHEN** 转录区有内容滚动到输入坞覆盖的区域
- **THEN** 该区域出现从透明到内容层底色的渐变覆盖层，高度跟随 `--dock-height`
- **AND** 覆盖层不接收指针事件，且不遮挡「回到最新」按钮

#### Scenario: 没有悬浮 UI 元素的视图不使用该效果

- **WHEN** 渲染起始页或工作台（输入坞不贴底浮起）
- **THEN** 不施加滚动边缘效果

### Requirement: 控件几何按五档取值，胶囊只给大号

#### Scenario: 高密度区域不使用胶囊

- **WHEN** 渲染 mini / small / medium 档控件
- **THEN** 使用圆角矩形（`--radius-chip` 或 `--radius-control`），不使用胶囊

#### Scenario: 突出操作使用胶囊

- **WHEN** 渲染 large 档按钮，或带 `data-size="xlarge"` 的按钮
- **THEN** 使用 `--radius-pill`，高度分别为 `--control-h-lg` 与 `--control-h-xl`

#### Scenario: 嵌套容器同心

- **WHEN** 一个容器嵌套在另一个容器内
- **THEN** 内层圆角按 `outer − padding` 取档位上的相应值，不写字面量

### Requirement: 三个系统无障碍开关全局生效

#### Scenario: 降低透明度时不透明度与模糊一起改

- **WHEN** 系统开启 `prefers-reduced-transparency`
- **THEN** `--material-alpha` 提高到接近不透明，`--material-blur` 归零，
  **且两者必须同时生效**——只关模糊而保留半透明会让正文直接压在背后内容上

#### Scenario: 提高对比度时边界交给描边

- **WHEN** 系统开启 `prefers-contrast: more`
- **THEN** `--border` 与 `--material-edge` 提高对比，材质退到几乎不透明

#### Scenario: 减少动态效果时浮层不做动画

- **WHEN** 系统开启 `prefers-reduced-motion`
- **THEN** 对话框、抽屉、下拉菜单的动画与过渡时长降到可忽略

## REMOVED Requirements

### Requirement: 液态玻璃作为可选内置样式

**移除原因**：材质不是一种可选皮肤，而是两层模型的组成部分；该实现以紫色氛围渐变与
全屏光斑为主要表达，把读区也做成玻璃，与两层模型冲突。内置样式因此从 5 个减为 4 个。
其中「侧栏与读区同族浮起」「输入坞浮层化」两条属于布局而非配色，已保留并改为默认生效。

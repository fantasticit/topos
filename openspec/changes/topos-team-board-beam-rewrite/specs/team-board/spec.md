# 规格：团队看板成员卡的「进行中」记号

## MODIFIED Requirements

### Requirement: 还在跑的成员卡带一圈进行中描边

名册里**只有** `status` 为 `running` 的成员卡挂这层记号；它用语义色 `--tone-blue`
（本仓的"进行中"）画成一圈描边，**不使用任何独立色板、不漂色相、不提亮**。
描边外侧可以有一层紧贴亮头的辉光，但它被关在一条贴边带里，不漫进正文区、不往卡外溢。

它是"这张还在跑"的第二个说法（第一个是抬头那枚状态胶囊），对读屏隐藏。

![S1 方案对照 · 亮色](../../assets/S1-options-light.png)

#### Scenario: 只有运行中的那张挂记号

- **WHEN** 名册里同时有运行中、已完成与失败的成员卡
- **THEN** 只有运行中那张带这层记号，其余状态一张都不带

#### Scenario: 记号不进无障碍树

- **WHEN** 渲染运行中的成员卡
- **THEN** 该记号 `aria-hidden` 为真，且不接收指针事件

#### Scenario: 记号只引语义色

- **WHEN** 检查这层记号的样式
- **THEN** 它引用的颜色 token 只有 `--tone-blue`
- **AND** 它不施加 `hue-rotate` / `brightness` / `saturate`
- **AND** 渐变里不出现裸 `transparent`

#### Scenario: 辉光只有一处，且不回到"光斑大"那一档

- **WHEN** 检查这层记号的样式
- **THEN** 整段里只有一处 `blur`，半径不超过 4px
- **AND** 它长在辉光那一层自己身上，不在与实边共用的规则里
- **AND** 辉光那条贴边带不宽于 4px（带宽是辉光漫进卡内多深的唯一决定因素）

### Requirement: 描边的亮度由对比度两头夹住

整圈实边压在它真正落到的底上，对卡片底的对比度不低于 WCAG 2.1 SC 1.4.11 的非文本 3:1；
沿边走的亮头对这圈实边的对比度不低于 1.5:1。

#### Scenario: 亮色与暗色两档都过下限

- **WHEN** 在亮色档或暗色档下渲染
- **THEN** 实边对卡片底的对比度 ≥ 3:1

#### Scenario: 亮头仍读得出来

- **WHEN** 在亮色档或暗色档下渲染
- **THEN** 亮头对实边的对比度 ≥ 1.5:1

### Requirement: 减少动态效果时退化成静止且仍可辨识

系统偏好 `prefers-reduced-motion: reduce` 与应用内「动效 · 始终减少」
（`html[data-motion='reduce']`）**两个判据各自**都要落到这层记号上。

![S6 实现验收 · 暗色](../../assets/S6-final-dark.png)

#### Scenario: 动画停死而记号不撤

- **WHEN** 任一判据成立
- **THEN** 转着的那一层整个不画（`display: none`），而不是把它的动画停掉或设成
  `animation-duration: 0.01ms`
- **AND** 那圈静止的实边仍然画得出来，"这张还在跑"仍然读得出

### Requirement: 转的是一个真元素，不注册自定义属性

靠 `@property` 注册出来的角度有一个安静的悬崖：属性未注册时 `var()` guaranteed-invalid，
带着它的整条声明作废。这层记号**不走那条路**。

#### Scenario: 不出现 `@property`

- **WHEN** 检查这层记号的样式
- **THEN** 其中不出现 `@property`，也不出现任何注册出来的角度属性

#### Scenario: 转的是元素自己

- **WHEN** 检查驱动它的关键帧
- **THEN** 关键帧推的是元素的 `rotate`，整整一圈
- **AND** 转着的那个方块与卡片的长宽比无关（`aspect-ratio: 1`）

# 规格：图片主题下的文字局部底

初稿图见 `../../design.md` §7（S1～S4，状态：初稿／待确认，2026-09-18）。

## ADDED Requirements

### Requirement: 壁纸档下文字自带一层跟着字形走的局部底

设了图片主题时，内容层与侧栏的文字必须在字形周围获得一层局部底，
使**文字对它紧邻那一圈底的对比度不再取决于壁纸**。

局部底以 `text-shadow` 实现，颜色取 `--background`，
**不得**使用 `mix-blend-mode`、`backdrop-filter` 或 `-webkit-text-stroke`。

#### Scenario: 设了壁纸时局部底存在

- **WHEN** 根节点带 `data-bg-image='on'`
- **THEN** `--text-halo` 是一条多层 `text-shadow`，颜色取自 `--background`
- **AND** 画薄纱（`--surface-veil`）的那两处表面同时读 `var(--text-halo)`

#### Scenario: 没有壁纸时逐字节回到今天

- **WHEN** 根节点不带 `data-bg-image='on'`
- **THEN** `--text-halo` 的值是 `none`，也就是 `text-shadow` 的初值，
  计算样式与不写这条声明逐字节相同

#### Scenario: 三种壁纸下同一档文字的对比度不再离散

- **WHEN** 壁纸取纯黑、中间调（128 灰）与纯白三种
- **THEN** 同一档文字在三者上的对比度彼此相差不超过 2%
- **AND** 每一档都不低于它在无壁纸时的设计口径的 98%

#### Scenario: 颜色 token 与语义色不受影响

- **WHEN** 壁纸档下渲染带语义色的文字（状态、告警）
- **THEN** 文字自身的 `color` 仍由原 token 给出，不经过任何混合模式

### Requirement: 不采纳 difference 混合

`mix-blend-mode: difference` 在本仓的读区底色（中间调）上失效，
且会反掉语义色、建立层叠上下文。**主题层不得引入它。**

#### Scenario: 主题层没有混合模式与背景滤镜

- **WHEN** 检查主题层样式表
- **THEN** 其中不出现 `mix-blend-mode` 与 `backdrop-filter`

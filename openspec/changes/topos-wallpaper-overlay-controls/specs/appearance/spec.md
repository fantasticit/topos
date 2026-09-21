# 外观：壁纸叠加

## ADDED Requirements

### Requirement: 壁纸叠加随皮肤保存

主题清单（`SkinManifest.heroComposition` / `HeroComposition`）SHALL 接受三个可选字段：
`maskColor`（`#RRGGBB`，不带透明度）、`maskOpacity`（0 到 1）、`panelOpacity`（0 到 1）。
三者 SHALL 与焦点、安全区住在同一张表上，随皮肤一起落盘、读回与生效。

三者 SHALL 全部可缺省；缺席的那一格 SHALL 落回界面样式表里那一档，而不是把整张表作废。

#### Scenario: 模型经 theme_save 写下叠加

- **WHEN** 模型调用 `theme_save` 并给出 `heroComposition.maskColor = "rgb(51, 68, 85)"`
- **THEN** 盘上那份主题的 `heroComposition.maskColor` 是 `"#334455"`（**落盘一律六位**，
  因为界面那一层的 `hexToChannel` 只认六位）

#### Scenario: 越界与不合法写法被点名拒绝

- **WHEN** 输入里 `maskOpacity` 是 `1.4`、或 `maskColor` 是 `#33445580`
- **THEN** 返回一句点得出是哪一项、以及为什么的中文；**不得夹到边上，也不得静默丢掉**
- **AND** 桌面那条 `desktop.skin.save` 交出去的 SHALL 是同一句话，不加前缀不改措辞

### Requirement: 叠加的缺省与今天逐位相同

未设置这三格时，屏幕上的遮罩与面板薄纱 SHALL 与本 change 之前逐位相同：
遮罩浅色档 `#FFFFFF` 46%、深色档 `#000000` 52%，面板薄纱两档共用 52%。

界面用的那一份缺省与样式表里那一份 SHALL 由用例逐位对账——两份写法就会漂，
而漂了之后「恢复默认」拿到的不是今天这一档。

#### Scenario: 没设过的用户

- **WHEN** 一套带壁纸的主题没有给这三格
- **THEN** 根节点上 `--bg-mask` 与 `--surface-veil-opacity` **一格都不写**，
  由样式表里那两档生效

### Requirement: 「壁纸叠加」一节

「外观」页 SHALL 在「样式」与「偏好」之间给出一节「壁纸叠加」，含三行控件
（遮罩颜色 / 遮罩不透明度 / 面板不透明度）与一枚「恢复默认」。

**当前主题没有壁纸时这一节 SHALL 整个不出现**（不是禁用）。
一格都没设过时「恢复默认」那一行 SHALL 不出现。

两条滑块的名称与方向 SHALL 一致：往右都是这一层压得更实、正文更清晰。

初稿见 [S1](../../assets/S1-wallpaper-overlay-draft.png)（v1 / 2026-09-18 /
已实现，第三行的名称与方向按 design 决定三改过）。

#### Scenario: 拖动期间不落盘

- **WHEN** 用户拖动任一条滑块，期间产生若干次值变化
- **THEN** 屏幕上当场跟着变（根节点上那两格 CSS 变量被改写）
- **AND** 期间 **SHALL 一次都不向宿主推送**
- **WHEN** 用户松手
- **THEN** 提交恰好一次，交的是松手那一刻的值

#### Scenario: 只动一格

- **WHEN** 用户只拖了面板那一条
- **THEN** 落盘的 `heroComposition` 里只有 `panelOpacity`，
  遮罩那两格 SHALL 不被一起钉成缺省（否则切一次明暗会发现遮罩颜色不跟着换）
- **AND** 主题作者给的 `focusX` / `focusY` / `safeArea` SHALL 原样留在表上

#### Scenario: 恢复默认

- **WHEN** 用户点「恢复默认」
- **THEN** 这三格被撤掉，焦点与安全区留着；一格不剩时整张表一并撤掉

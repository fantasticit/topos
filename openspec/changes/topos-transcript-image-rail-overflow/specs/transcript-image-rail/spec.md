# 对话里的图片画廊

初稿见 `../../design.md`（UX-01，v0.1）。

![暗色](../../assets/image-rail-v0.1-dark.png)

## Requirement: 多张图只在轨道内滚动

### Scenario: 一轮产出的图放不下一行

- **WHEN** 图片总宽度超过对话列
- **THEN** 对话区不横向滚动
- **AND** 轨道占满对话列宽度，可以横向滚动或用翻页钮切换

### Scenario: 只有一张图

- **THEN** 图片按自身比例显示，不占满整行

## Requirement: 翻页钮在各状态下读得出来

初稿见 `../../design.md`（UX-02，v0.2，实现后补录）。

### Scenario: 指针悬停在翻页钮上

- **THEN** 底色、描边与投影与静止时相同

### Scenario: 键盘聚焦到翻页钮

- **THEN** 描边变色，底色不变

### Scenario: 系统开启减少动态效果

- **WHEN** 点击翻页钮
- **THEN** 轨道一步到位，没有平滑滚动

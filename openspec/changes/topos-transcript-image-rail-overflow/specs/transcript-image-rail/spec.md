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

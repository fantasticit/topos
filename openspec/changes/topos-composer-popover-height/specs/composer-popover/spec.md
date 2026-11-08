## MODIFIED Requirements

### Requirement: 输入框工具条浮层正文使用已分配的高度

#### Scenario: 展开浮层后直接阅读完整正文

- **GIVEN** 插件已通过 `surface.report` 上报正文所需高度
- **WHEN** 用户打开输入框工具条浮层，或已打开的浮层收到新高度
- **THEN** 隔离页面的视口 SHALL 填满宿主分配的正文区域
- **AND** 正文等于或小于视口时 SHALL 完整显示，正文确实溢出时仍可滚动

S-APP-09b，高度修复初稿 v1，2026-11-08，状态为初稿。设计源为[原始浮层设计](../../../topos-unified-plugin-boundary/assets/composer-popover-addon-v1.html)。

![S-APP-09b 亮色初稿](../../assets/draft-light.png)
![S-APP-09b 窄窗暗色初稿](../../assets/draft-dark.png)

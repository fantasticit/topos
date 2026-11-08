# 输入框浮层正文高度

S-APP-09b，高度修复初稿 v1，2026-11-08，状态为初稿。复用[原始设计源](../topos-unified-plugin-boundary/assets/composer-popover-addon-v1.html)的展开态，去掉虚线和界面标注后截取浮层。

![S-APP-09b 亮色初稿](assets/draft-light.png)
![S-APP-09b 窄窗暗色初稿](assets/draft-dark.png)

从输入框工具条打开浮层，按摘要、分类、底部说明的顺序阅读。正文视口继承宿主已分配的高度。空间足够时，四个分类与说明可直接阅读。内容确实溢出正文视口时仍可滚动，标题行和关闭按钮位于正文上方。窄窗中的长说明可自然换行，由界面重新上报高度。

关闭按钮、Escape、点击浮层外和再次点击入口沿用既有关闭及焦点恢复路径。加载、无用量与读取失败沿用[原设计的状态](../topos-unified-plugin-boundary/assets/ux-composer-popover-addon-v1-states-light.png)，并沿用既有权限和动效。

浏览器复现中，宿主已为正文分配 232 px，但隔离页面只有 150 px 的默认视口。中间承载层只有最小高度，打断了 iframe 的百分比高度解析。

# 原生输入坞验证

![S0-NATIVE-PROBE v1 结构初稿](../../assets/native-glass-probe-design.png)

版本 v1 · 2026-09-16 · 状态：初稿 · 源：`assets/native-glass-probe-design.html`。

场景：独立窗口中，NSGlassEffectView 的 contentView 承载透明输入 WebView；底层正文 WebView
提供合成背景 A/B。切换玻璃时只替换承载层，不更改底层图像；切换背景验证实时采样。
输入与按钮消息仅在内存验证。关闭窗口释放全部视图。不连接实际后台，不允许真正发送。
亮暗、窄窗、焦点与长文本分别验证；不支持的系统明确拒绝运行。

# 原生输入坞玻璃：验证原型

> **已撤销（2026-09-16）。** 这份 change 描述的东西**已经不在代码里了**——用户明确
> 要求去掉界面里的液态玻璃与受触发光，随后连系统那一层（`NSVisualEffectView` +
> 透明窗口）一并撤掉。撤销的经过、逐条删了什么、以及为什么，记在
> `openspec/changes/topos-hig-global-ux/design.md` 的「液态玻璃整套撤销」一节。
>
> **正文以下一个字没改**：它是当时真做过、真量过的记录，留着是为了让下一个人在重新
> 考虑这条路之前先读它，而不是从零再试一遍。

S0-NATIVE-PROBE v1 · 2026-09-16 · 状态：结构初稿，不是用户已确认的生产设计。

![结构初稿](assets/native-glass-probe-design.png)

设计源：`assets/native-glass-probe-design.html`。只继承输入坞位置与圆角，不改变应用布局。
测试窗口与生产应用隔离，不连接后台，不读取会话或提交任务。

## Direction contract

THESIS：用原生玻璃直接采样 WebKit 合成内容，不再靠固定渐变模拟折射。
OWN-WORLD：沿用象外中性亮暗工作面与 24px 输入坞圆角；校准色块只作合成测试数据。
STORY：切换材质、背景和主题，观察变化；输入文本并执行本地发送校验；关闭窗口即退出。
FIRST VIEWPORT：正文 WebView 为背景，输入坞是原生玻璃内的独立透明 WebView。
FORM：用户明确指定的局部原生验证，不做视觉世界概念抽选。
FINISH：unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## 验收与边界

- 独立光学校准背景开/关对照；A/B 变化必须来自底层 WebView。
- 亮/暗、1180px 与 760px、长文本、输入焦点、点击与窗口关闭。
- 原生材质不可用时明确报错，不替换为 CSS 假效果。
- macOS 26 支持基础原生玻璃；`effectIsInteractive` 需 macOS 27，必须 availability guard。
- 原型输入不是生产 React Composer；跨 WebView 状态、权限、mention 和浮层接缝尚未实现。
- 本轮仅可行性测试，不改生产代码，不创建 PR；不把本轮原型截图当成实现前设计图。

参考：Apple `NSGlassEffectView`、WWDC25 Build an AppKit app with the new design。

# 按上报高度铺满内嵌界面

## 问题

在 1280×800 的桌面窗口中，右栏分区下方已经留出完整内容空间，但隔离 iframe 停在 HTML 缺省的 150px，后续内容被截断。macOS 真机在 iframe 内测得视口 `607×150`、根元素约 `699.9px`、滚动高度 `700px`；`html`、`body` 的高度均为 `700px`，`overflow` 均为 `visible`，没有内部滚动容器。界面量高和 `surface.report` 上报正确，右栏落点也已增长至约 `700px`。

初始截断位于平台的高度传递链：落点包裹层有上报高度，`PluginSurfaceHost` 的 `inline` `.surface` 只有最小高度、没有确定高度，故其子 iframe 的百分比高度不能解析，停在 `150px`。右栏包裹层的后代 iframe 规则不能代替中间容器建立高度链。

平台补上 `.surface` 的百分比高度后，评审发现另一半约束：部分插件独立 HTML 入口继承 `tokens.css` 的 `html, body, #root { height: 100%; overflow: hidden; }`，却未按内容布局解除。其高度上报量的是 `#root`，于是「落点高度 → iframe 视口 → 根高度 → 上报」闭环，把原本约 `150px` 的 iframe 缩到 `96px`，输入框附加件甚至退到 `64px`。团队插件的独立入口已有解除规则，因而没有出现这次回归。

## 范围

保留 `@topos/app` 中 `inline` 隔离界面的高度链；逐一核对 manifest 声明的 `inline` 入口，并在仍继承全屏根规则的插件自身解除根尺寸和裁切。浏览器用例挂载真实 `PluginSurfaceHost` 与右栏分区，以实际根高度上报，覆盖内容增长和缩短。保持 `page`、`workspace` 与 `popover` 的既有尺寸行为；不修改量高或上报协议。平台实现、注释和测试夹具只使用通用界面概念。

收尾范围：`turn-footer` 已随内容缩至一行，脚注内 antd `Tooltip` 的浮层仍在 iframe 文档中绘制，越过视口的精确用量提示被裁切。将该提示交给按钮的原生 `title`，保持四项用量内容、按钮操作与无用量分支不变；不扩大 iframe，也不改其它界面。

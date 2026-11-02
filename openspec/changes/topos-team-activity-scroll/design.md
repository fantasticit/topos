# 设计

## S1 · 高度链局部 UX 初稿

![S1 上报高度与隔离视口的前后对照](assets/S1-v2.png)

屏幕 S1，版本 v2，2026-11-02，状态：初稿。可编辑源：`assets/ux-sketch.py`。v1 将截断归因于界面内部布局，已被真机实测证伪；v2 改为平台通用高度链示意。图片是局部结构示意，不冒充真机截图。

入口为会话右栏任一按内容高度落位的内嵌分区。用户沿右栏原有滚动区浏览至界面内容末端；转录中的同类实时卡也遵循同一高度传递规则。内容较短时无需滚动。加载、失败、断连、返回和键盘焦点行为沿用现状，没有新增操作、权限或破坏性动作。

macOS 真机在团队界面 iframe 内测得 `vp 607×150`、根元素约 `699.9px`、`scrollHeight 700px`；`html`、`body` 都高 `700px` 且 `overflow: visible`，没有内部滚动容器。右栏落点约 `700px`。该入口的断点是隔离 iframe 自身的 `150px` 高度。

`InspectorSections` 与 `LiveInstanceGroup` 都以像素高度设置 `.body`，并令直接包裹层 `.frame` 高 `100%`。两者都通过 `PluginSurfaceHost` 的 `.surface` 再嵌套 iframe；两份外层 CSS 也都对后代 iframe 写了 `height: 100%`。通用承载器让有确定父高度的 `inline` `.surface` 继承该高度，iframe 的百分比才能得到确定基准。无确定父高度时仍按内容布局。`page`、`workspace` 已有专用满高规则；`popover` 不使用这条新规则。

评审回归暴露了插件独立文档的另一端：`tokens.css` 为 App 定义的全屏根规则会锁住插件的 `#root`，而插件按 `#root.getBoundingClientRect().height` 上报。`inline` 入口必须在自己的 CSS 中将 `html`、`body`、`#root` 恢复为 `height: auto; overflow: visible`；继承 `min-height: 100%` 的入口还需取消该下限，才能随内容缩短。external-agent 的共享 `surface.css` 同时服务页面、面板与浮层，所以只给四个 `inline` HTML 入口标记文档根，并用该标记限定规则。MCP 的共享 `standalone.css` 同时服务页面入口，配置请求也按同样方式限定。团队入口已具备解除规则；日历的 `inline` 入口采用嵌入式执行，不拥有独立文档根。

验收映射：S1 长内容上报约 `700px` 后，分区落点、`.surface` 和 iframe 几何高度一致，iframe 内末端可见；右栏承担纵向滚动，不在界面内部另起滚动区。内容变为 `96px` 后，落点与 iframe 同步缩短；根元素不再由 iframe 的旧视口高度反向决定。亮暗主题及窄窗口保留同一结构，长文本换行由既有上报机制处理。键盘与焦点、减少动态效果保持现状。页面型、工作区型与浮层型界面作为回归边界。

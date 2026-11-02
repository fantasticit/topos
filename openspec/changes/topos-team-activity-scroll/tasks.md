# 执行记录

- [x] 核对真机几何证据：iframe 视口 `607×150`，根约 `699.9px`，滚动高度 `700px`，外层落点约 `700px`。
- [x] 定位根因：`inline` 承载层没有确定高度，百分比 iframe 高度失去基准；对照转录实时卡确认外层结构同型。
- [x] 将 S1 更新为平台通用高度链的 v2 局部 UX 初稿，并同步 proposal、design、spec。
- [x] 指挥已独立提交 v2 初稿与 spec；进入界面实现。
- [x] 写真实 iframe 浏览器用例，挂真实 `InspectorSections` 与 `PluginSurfaceHost`；浏览器由指挥运行，当前沙箱未取得红绿结果。
- [x] 在通用承载器给 `inline` 建立百分比高度链；`page`、`workspace` 专用规则未动，`popover` 未命中新规则。
- [x] 核对全部 `inline` 挂载点：会话检视分区、转录实时卡的父级均由上报像素高度确定，直接包裹层高 `100%`；输入框内顶部/底部附加件的 `.band` 由上报值定高；输入框上方附加件的 `.addon` 为零高悬浮落点，其 iframe 保持 `180px` 绝对定位；配置请求界面有固定父高度；进程反馈无固定父高度，百分比按自然高度解析。目录中 `inline` 还可用于这些槽位，其余页面、工作区、浮层布局不受本选择器影响。
- [ ] 变异检验：当前沙箱不可启动 Playwright，而 jsdom 没有布局计算；待指挥运行浏览器用例时，临时移除新增的 `inline` 高度规则，记录变红条数，再逐字节还原并复跑。当前未执行，不声称杀死变异。
- [x] 相关 jsdom 用例 5 个文件、70 条通过；`@topos/app` lint、typecheck、依赖包构建、Sumi `run check` 与 Prettier 检查通过。
- [ ] 指挥在可启动浏览器与桌面真机的环境验收浏览器用例、亮暗主题和窄窗口。

当前沙箱不能写 git 元数据；本阶段只改工作区文件，不执行提交。Playwright 在当前沙箱不可启动，浏览器用例及其 Red → Green → 变异检验由指挥运行，不记为本地通过。

## 真机验收

macOS 原生窗口，构建 `1c0cbe69f`，隔离目录里经真实团队流程产生的示例会话，不含用户数据。修复前 iframe 视口 150、内容 700，修复后成员、总进度与工作项依赖完整可见。

![亮色，窗口 1280](assets/live-light-team-panel-1280-1c0cbe69f.png)

![亮色，窄窗 820](assets/live-light-team-panel-narrow-820-1c0cbe69f.png)

![暗色，窗口 1280](assets/live-dark-team-panel-1280-1c0cbe69f.png)

![暗色，窄窗 820](assets/live-dark-team-panel-narrow-820-1c0cbe69f.png)

点右栏成员后，转录把这位成员的抬头对齐视口顶部：

![亮色，从右栏定位成员](assets/live-light-team-reveal-1280-1c0cbe69f.png)

Windows 未验证。

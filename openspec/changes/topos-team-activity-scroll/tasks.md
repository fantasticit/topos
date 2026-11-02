# 执行记录

- [x] 核对真机几何证据：iframe 视口 `607×150`，根约 `699.9px`，滚动高度 `700px`，外层落点约 `700px`。
- [x] 定位根因：`inline` 承载层没有确定高度，百分比 iframe 高度失去基准；对照转录实时卡确认外层结构同型。
- [x] 将 S1 更新为平台通用高度链的 v2 局部 UX 初稿，并同步 proposal、design、spec。
- [x] 指挥已独立提交 v2 初稿与 spec；进入界面实现。
- [x] 写真实 iframe 浏览器用例，挂真实 `InspectorSections` 与 `PluginSurfaceHost`；浏览器由指挥运行，当前沙箱未取得红绿结果。
- [x] 在通用承载器给 `inline` 建立百分比高度链；`page`、`workspace` 专用规则未动，`popover` 未命中新规则。
- [x] 核对全部 `inline` 挂载点：会话检视分区、转录实时卡的父级均由上报像素高度确定，直接包裹层高 `100%`；输入框内顶部/底部附加件的 `.band` 由上报值定高；输入框上方附加件的 `.addon` 为零高悬浮落点，其 iframe 保持 `180px` 绝对定位；配置请求界面有固定父高度；进程反馈无固定父高度，百分比按自然高度解析。目录中 `inline` 还可用于这些槽位，其余页面、工作区、浮层布局不受本选择器影响。
- [x] 评审变异检验：指挥临时撤掉平台的 `inline` 高度规则后，旧浏览器用例以 `expected 150 to be 700` 变红；规则已还原。该记录来自指挥，本轮未重跑。
- [x] 将浏览器夹具改为从实际根高度上报，并覆盖内容由 `700px` 缩至 `96px`；本轮浏览器用例未运行，红绿结果待指挥验证。
- [x] 核对全部 manifest 中声明 `inline` 的界面，插件根规则见下表；在 external-agent 与 MCP 插件自身的样式中按入口解除全屏规则。
- [x] 本轮静态与非浏览器验证：顺序构建两个插件的依赖及插件本身；`@topos/app` typecheck、三个包 lint、Prettier、Sumi `run check`、相关 App 用例 60 条、插件边界用例 58 条均通过。Impeccable 样式检测无发现，`git diff --check` 通过。
- [ ] 指挥在可启动浏览器与桌面真机的环境验收新浏览器用例、各入口高度收缩、亮暗主题和窄窗口。

## `inline` manifest 入口与文档根核对

| 插件           | 界面 id              | 执行与根规则                                                                    | 本轮处理                                           |
| -------------- | -------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------- |
| calendar       | `calendar-reminders` | `embedded`，挂在宿主已有文档中，没有独立 `html/body/#root`                      | 无需解除                                           |
| external-agent | `agent-runs`         | 独立 `runs.html`，原先继承全屏根规则                                            | 在插件 `surface.css` 中按 `inline` 入口解除        |
| external-agent | `turn-footer`        | 独立 `turn.html`，原先继承全屏根规则                                            | 同上                                               |
| external-agent | `grant-row`          | 独立 `grant.html`，原先继承全屏根规则                                           | 同上                                               |
| external-agent | `session-identity`   | 独立 `identity.html`，原先继承全屏根规则                                        | 同上                                               |
| mcp            | `setup-request`      | 独立配置请求文档，原先继承全屏根规则和 `min-height: 100%`                       | 仅此入口解除高度、下限和裁切；共享页面入口不受影响 |
| team           | `member-cards`       | 独立文档，`surface-cards/standalone.css` 已设 `height: auto; overflow: visible` | 无需修改                                           |
| team           | `team-activity`      | 独立文档，共用上述样式                                                          | 无需修改                                           |

页面、工作区与浮层入口没有标记 `data-surface-inline`，仍按各自既有布局；平台包未引入插件标识或领域词。

## 真机验收

macOS 原生窗口，构建 `1c0cbe69f`，隔离目录里经真实团队流程产生的示例会话，不含用户数据。修复前 iframe 视口 150、内容 700，修复后成员、总进度与工作项依赖完整可见。

![亮色，窗口 1280](assets/live-light-team-panel-1280-1c0cbe69f.png)

![亮色，窄窗 820](assets/live-light-team-panel-narrow-820-1c0cbe69f.png)

![暗色，窗口 1280](assets/live-dark-team-panel-1280-1c0cbe69f.png)

![暗色，窄窗 820](assets/live-dark-team-panel-narrow-820-1c0cbe69f.png)

点右栏成员后，转录把这位成员的抬头对齐视口顶部：

![亮色，从右栏定位成员](assets/live-light-team-reveal-1280-1c0cbe69f.png)

Windows 未验证。

## 指挥验收（2026-11-02）

- 浏览器用例 1 条通过，对话区回归 38 条通过。
- 变异：去掉夹具对全屏根规则的解除后，用例变红（根量到视口高度，回到闭环），已还原。
- external-agent 与 MCP 的内联入口只有构建与单元层验证，没有在真机上运行真实入口，这是剩余证据缺口。

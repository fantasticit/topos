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
- [x] 第一轮静态与非浏览器验证：顺序构建两个插件的依赖及插件本身；`@topos/app` typecheck、三个包 lint、Prettier、Sumi `run check`、相关 App 用例 60 条、插件边界用例 58 条均通过。Impeccable 样式检测无发现，`git diff --check` 通过。此记录仅指第一轮，不代表第二轮结果。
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

macOS 原生窗口，构建 `f74475740`（定位成员一张仍是 `1c0cbe69f`），隔离目录里经真实团队流程产生的示例会话，不含用户数据。修复前 iframe 视口 150、内容 700，修复后成员、总进度与工作项依赖完整可见。

![亮色，窗口 1280](assets/live-light-team-panel-1280-f74475740.png)

![亮色，窄窗 820](assets/live-light-team-panel-narrow-820-f74475740.png)

![暗色，窗口 1280](assets/live-dark-team-panel-1280-f74475740.png)

![暗色，窄窗 820](assets/live-dark-team-panel-narrow-820-f74475740.png)

点右栏成员后，转录把这位成员的抬头对齐视口顶部：

![亮色，从右栏定位成员](assets/live-light-team-reveal-1280-1c0cbe69f.png)

Windows 未验证。

## 指挥验收（2026-11-02）

- 浏览器用例 1 条通过，对话区回归 38 条通过。
- 变异：去掉夹具对全屏根规则的解除后，用例变红（根量到视口高度，回到闭环），已还原。
- external-agent 与 MCP 的真实内联入口仅有构建验证。浏览器用例加载的是同型规则夹具，没有加载这两个插件的真实入口；真机也未运行这些入口。这是剩余证据缺口。

## 第二轮评审退回（2026-11-02）

- [x] 定位 `30px` 与 `0` 高度时的点击遮挡：确定高度的 `.body` 已收缩，通用承载器原有 `64px` 下限仍撑大透明 iframe；无确定父高度的反馈仍需该下限。修法与 UX 局部前后关系已写入 design。
- [x] 浏览器夹具加紧邻后续按钮；用例覆盖 `96px`、`30px`、`0` 的主体、承载器与 iframe 高度，以及按钮的 `elementFromPoint` 命中。按指挥要求本沙箱不运行浏览器用例，红绿结果待指挥验证。
- [x] 只在确定高度的检视分区、转录实时卡与输入框内附加行解除 `inline` 下限；无确定高度入口保留 `64px`，`popover` 不受影响。
- [x] MCP 失败态提升选择器优先级，保留提示居中所需的 `12rem` 下限；注释改为固定高度与 iframe 内滚动的实际语义。
- [x] 第二轮非浏览器验证：`pnpm --filter '@topos/app^...' build` 通过；App 受影响的 7 个 jsdom 文件共 40 条用例通过；App 与 MCP 的 lint、typecheck 均通过；Prettier 与 `git diff --check` 通过。Sumi 首次因检查期间用例文件格式化而拒绝采纳结果，文件稳定后重跑 `run check` 通过。Impeccable 检测报出 4 项警告，均位于本轮未改动的既有声明（检视分区边框与三处高度过渡）；本轮不扩大范围修改。
- [ ] 第二轮浏览器红绿与变异检验由指挥在可启动 Playwright 的环境运行并记录；本沙箱不声称通过。

## 脚注提示收尾（2026-11-02）

- [x] 确认 `ExternalTurnActions` 只有有数分支使用 antd `Tooltip`，其 iframe 内浮层会被一行高的视口裁切；S2 v1 局部初稿与 proposal、design、spec 已单独提交（`996bfa9e3`）。
- [x] 有数分支将原提示内容放到按钮原生 `title`，移除 antd `Tooltip`；按钮无障碍名称与点击入口保持原状。回归用例验证四项原始用量数值及悬停后没有页面浮层。旧实现下 8 条用例中新增的 1 条变红（页面出现 `role="tooltip"`），实现后 8 条通过；相邻入口用例合计 12 条通过。
- [x] 手工变异：将按钮 `title` 暂时改成 `undefined`，8 条用例中新增的 1 条变红，其余 7 条通过；源码已逐字节还原，`diff -q` 无差异且 SHA 相同。
- [ ] 真机验证系统原生提示能否越过单行 iframe 边界、亮暗主题及窄窗效果；本轮未验证，不把 jsdom 结果当作真机证据。

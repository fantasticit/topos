# R8a 外壳与共享层

## 事前差异清单（2026-11-27）

初稿沿用用户明确指定的 Cindy 真机图 39、pairs8 的 light/dark-home、light/dark-more-menu、light/dark-通用；已逐张查看。同时查看问题图 30、32、33、34、36、37、38、40、41、42。参考根目录为用户指令的 `scratchpad/device`；设计包 `assets/v6/frames` 为既有初稿；另已查看场景001、011的亮暗原型图，和R8指定Cindy真机存在样式差异时以本轮Cindy源码/截图为准，不生成另一套近似图。

| 页面 / 区块         | Cindy 目标 / 来源（参考源码 renderer 下）                                                       | 改前（本仓）                                                                         | 实施目标                                                                                                        |
| ------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| 设置外壳 / 顶边     | 两栏延伸至顶边，交通灯叠左栏；dark-通用、图39                                                   | app-settings.module.css:3 留 titlebar-inset，顶端暴露旧壳                            | macOS overlay 下 inset:0，左侧顶部保留安全区；Windows 保留系统窗控带                                            |
| 设置 / 导航         | SettingsSidebarNav.tsx:33 高36、gap10、px12、图标15；源码使用 Lucide stroke1.8                  | 高36、gap10、图标15；已有规格基本一致                                                | 保留尺寸；不改分页内容和分组；图标库差异单列                                                                    |
| 首页 / 固定导航     | SidebarTopNav.tsx:79 高32、gap10、px12；图标15 stroke1.8                                        | Phosphor16；选中新建使用 fill                                                        | 共享容器统一15/16，清除填充图标偏差；无法新增图标依赖则明确未完全对齐                                           |
| 首页 / 用户卡       | UserInfoSection.tsx:427–556 高40、px6、头像27、gap10、名称14/600/18、版本10/13、右钮22圆形      | identityCard padding4，普通导航按钮整块hover，版本max-width50%且被footer flex撑挤    | 固定40，两行布局，整卡hover与轮廓一致，操作圆形22；两个22px圆钮分别打开真实「关于」与「设置」，不造远程下载能力 |
| 首页 / 动态分区标题 | TeammatesSection.tsx:569–628 高24，左24右12，操作20且hover/focus显示                            | header space-between 导致加号居中，始终显示操作                                      | 标题在左，操作组紧靠右，hover/focus/打开菜单可见，触屏常显                                                      |
| 首页 / 动态分区卡   | TeammatesSection.tsx:845–920 px10/py8/gap10，名称14/20，预览12/16，选中独立卡；用户图指定头像48 | 高64，头像38，pill按钮，gap10；无相对时间字段                                        | 头像容器48、卡片圆角8、两行截断、真实initials；时间和头像URL缺契约，留空不伪造                                  |
| 更多菜单            | SidebarTopNav.tsx:275–302 图标16/stroke1.8/gap10；dropdown-menu.tsx 行py6、px8、圆角8           | antd自定义svg未命中内置图标间隔，图标紧贴文字                                        | 在共享主题规范化 Menu/Dropdown 项图标槽16与gap10、行高32、圆角8                                                 |
| 使用情况 / 页签     | 点击应保持页面位置，键盘仍可进入切换                                                            | rc-component Tabs TabNode.js:52 focus() 无 preventScroll；ChoiceStrip 直接引用Tabs   | 共用PaneTabs拦截鼠标默认聚焦，使用preventScroll聚焦；ChoiceStrip接入同一实现；禁用内容切换高度动画              |
| 内容底 / 大面板     | Cindy单一页面底，只有局部卡片、浮层有独立表面；图41反例                                         | 共享surface-content图片档仍叠surface-veil，第三方根另铺底                            | 页面容器透明，局部卡片仍实底；提供共用页面/操作栏容器；插件内容底由R8b消费修复，不越界改页                      |
| 壁纸 / 模糊与抖动   | Cindy文字清晰，不需要全屏内容backdrop                                                           | tokens.css:1102全屏fixed backdrop-filter；媒体元素本身已有filter，贡献模式又隐藏伪层 | 删冗余全屏backdrop，根内容统一置于背景上；媒体自身模糊不动。桌面抖动未复现，不宣称根因已证实                    |
| 页头 / 操作         | 搜索→次操作→唯一主操作最右，无底图标钮；图40反例                                                | CollectionShell仅接受任意actions，没有操作分层槽                                     | 共用PageToolbar提供search/secondary/primary槽，CollectionShell真实接入；兼容现有actions                         |

## 静态排查与限制

- `SettingsShell` 只在栏目/显式锚点变化时恢复滚动；页内 tab 不应重新触发。显式深链仍需定位，但只滚设置内容容器，不让 scrollIntoView 影响整窗。关闭后的焦点归还使用 preventScroll。
- 共享 `native-chrome.css` 已统一隐藏非主对话滚动条并撤销 gutter，没有因 overflow auto 出现/消失产生预留轨道的来源。
- 侧栏数据从公开 plugin.call / parseSidebarSection 取得；公开条目只有 initials/summary/unread/input，没有头像URL和最近活动时间。不扩展其他切片拥有的契约，不把平台写成具体插件专用。
- 图标：Cindy为Lucide，当前app/ui只依赖Phosphor；本任务禁止新增依赖。统一现有库和容器，精确轮廓替换需要指挥授权依赖或提供共享图标资产。
- 持续抖动未在本环境复现；最可能风险为WKWebView全屏fixed backdrop与原生透明层的重复合成，其次媒体偏好effect反复清理/重投影。前者移除，后者位于分页能力范围，留真机确认；不声称源码扫描证明抖动已消失。

## 实施与验证

### 已接入的改动

- 场景 001–008 的共享外壳、设置外壳（011–030、139–145 等所有设置页）以及集合页共享工具栏已改；这些仅表示共享触点覆盖，不表示各分页内容和整个场景已逐页验收。
- 设置：macOS overlay 顶部从 titlebar-inset 改为0；安全区仍只作用于内容。导航搜索/离开焦点带 preventScroll；显式深链由设置容器自身 scrollTop 定位，移除 scrollIntoView 扩散到外层的路径。内容容器禁滚动锚定，保留每栏目滚动记录与草稿。
- 用户卡：实际 Sidebar 在 `app/shell/AppSidebar.tsx`（用户列出的侧栏职责），故仅对此实际调用点做最小接线；名称/版本由现有真实来源保持两行。主入口取消独立hover块，整卡40px，头像27px、gap10，两个22px圆形入口为关于/设置；footer 的 flex 规则限制为直接子按钮，避免覆盖内层操作钮。与 Cindy 的手机版入口/更新入口语义不同，因为没有对应已授权服务。
- 动态侧栏：小标题24px，右对齐操作组20px、gap2，hover/focus/菜单打开可见；触屏常显。头像容器48px，已有initials回退；卡片8px圆角，名称14/20、预览12/16，选中实色卡。真实空态仍不伪造卡片：只留标题和可用的新增入口；没有动作时保留既有配置提示。
- 菜单：共享主题覆盖 antd Menu 和 Dropdown 的自定义svg槽（16px，文字gap10，min-height32，圆角8），包括图标wrapper的内层svg。没有改插件自有图形。
- 工作底：`Layout.bodyBg`改透明，页面容器/集合壳透明，图片档`surface-content`不再重复叠veil；局部 Card、设置行、浮层保留独立实底。根应用在所有图片模式下都位于背景之上。未改 R8b 的具体页面 DOM，它需要移除页面自己的显式整面填充。
- 壁纸：移除 `html[data-bg-image=on]::after` 的全屏 backdrop-filter，保留可见度遮罩。媒体自身已有filter，且贡献模式本就隐藏伪层；所以此修改清除旧皮肤链冗余合成风险，**不能据此声称图36/持续抖动已经修复**。`text-shadow`正文当前本来就是none，没有把该项冒充新修复。
- 页签：`ChoiceStrip(kind=tabs)`改用`PaneTabs`；鼠标按下使用preventScroll聚焦并阻止原生默认聚焦，键盘方向键仍由antd处理；默认关闭切换动画，禁滚动锚定。`display:contents`事件边界不增加几何盒。实际使用情况页经ChoiceStrip接通。

### 公共接口（供指挥及 R8b/R8c 消费）

- `@topos/ui/v6.js` 新导出 `PageToolbar` / `PageToolbarProps`（也可使用 `@topos/ui/shared/ui/PageToolbar.js`）：`search`、`secondary`、`primary`、`children`、`ref`、`className`；新调用方只传一个primary。它已在CollectionShell与SettingsShell真实使用。
- `CollectionShellProps`新增`secondaryAction`、`primaryAction`，保留原`actions`。R8b自动化页将搜索设为`searchPresentation="expandable"`，次操作放secondaryAction，唯一主操作放primaryAction；旧actions的直接主按钮有视觉排序兼容，但嵌套菜单/按钮组需页面owner按新槽接入。图标按钮统一透明底及16px图标。
- 未更改宿主RPC、插件清单、公开侧栏数据契约、存储、依赖或lockfile。头像URL/活动时间若后续补齐，需契约owner与贡献owner共同接线。

### 验证命令与结果

- `pnpm --filter @topos/app exec vitest run test/app/composition/settings-registration.test.tsx test/app/composition/sidebar-sections.test.tsx test/app/shell/sidebar-geometry.test.tsx test/shared/ui/collection-interactions.test.tsx test/shared/theme/background-composition.test.ts test/features/preferences/ui/background-media.test.tsx test/features/preferences/ui/background-layer.test.tsx test/features/diagnostics/ui/usage-sections.test.tsx`：8文件、20用例通过。
- `pnpm --filter @topos/ui exec vitest run test/shared/theme/surface-config-provider.test.ts`：1文件、2用例通过。
- `pnpm --filter @topos/app typecheck`、`pnpm --filter @topos/ui typecheck`：退出0。
- `pnpm --filter @topos/app lint`、`pnpm --filter @topos/ui lint`：退出0。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：PASS `check#r20261127154249234-8eede0`，delta，退出0，无next；输出5项info来自相对基线的既有变更（control及4个渠道package.json），本片未修改这些文件。
- `git diff --check`：通过。
- 首次误用`pnpm --filter @topos/app test -- <文件>`，Vitest开始跑包内其他测试，已中止；不将那次输出计为定向验证。正确命令为上方exec形式。
- 本片为非核心界面/薄封装变更，复用现有行为与几何用例，不新增文案/颜色断言或伪造核心变异检验。没有运行全仓测试，没有启动端口，也没有提交/推送。

### 必须真机复核（本片不宣称像素验收通过）

1. macOS 1280×800亮暗、800px窄窗：打开设置及滚到导航底部，检查整窗顶边一体、交通灯可操作、返回/搜索不被拖拽区覆盖；Windows窗控带不被遮挡。
2. 新建一条真实侧栏记录，检查头像回退48、名称和预览单行、选中白/暗卡；空列表只留可用新增入口；Tab进入操作组后可见，菜单打开移出标题仍可操作。
3. 用户卡分别hover主入口、关于、设置，轮廓不得错位；长名称截断，真实版本不能只剩v…；两圆钮打开真实页面。
4. 使用情况：滚动后点击概览/明细/历史，检查设置滚动容器位置和页签可见性；方向键+Enter可切换，禁用页签不聚焦；栏目切换后原位置/草稿仍保留。
5. 图片/视频壁纸、亮暗、减少透明/动态、原生透明开关各一遍；记录模型组/存储空闲10秒的容器矩形、scrollTop及根style变动次数，同时录屏。若几何/DOM均不变而视觉抖动仍在，继续查WKWebView/原生材质合成；若根style或媒体反复切换，先查BackgroundMedia偏好effect身份（位于其他owner），不要继续盲调CSS。
6. 图41具体页面若仍有显式底色大面板，R8b须移除其根填充，采用本片透明Layout；R8c同理处理页内大面板。工具栏由R8b按新槽接入后检查顺序与键盘顺序一致。

### 未完成与指挥裁决

- Lucide精确轮廓/1.8描边没有实现：禁止新增依赖，而本仓Phosphor为填充轮廓，CSS不能把它正确转换为Lucide。需批准共享Lucide依赖或提供有许可的图标资产；本片仅统一尺寸、权重与间距。
- 真实头像/相对时间没有字段，不伪造；需要契约owner扩展后贡献owner提供真实值。
- 图36模糊和持续抖动没有实机复现，移除的是已识别的冗余全屏合成风险，实际原因仍待指挥真机证据；没有改原生窗口配置。
- 产品页面内容均未越界修改；共享容器不能自动抹掉页面自身的显式背景，R8b/R8c需要消费。

### 根因置信度补充

图34与图37/38/33均有明确的CSS/布局路径可解释症状。图42发现两条真实风险路径（原生tab聚焦与设置壳scrollIntoView），本片移除它们，但未在桌面复现相同滚动，不能把排查发现等同于根因实证。图36/30/32只完成静态排查与降风险，最可能的原生合成假设仍需真机对照证实。当前主题与媒体代码已经对部分场景隔离了背景层，故不能笼统声称全屏模糊层一直覆盖正文。

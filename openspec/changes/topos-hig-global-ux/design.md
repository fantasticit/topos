# 设计：全局 UX 换到 HIG 基线

## 交付物性质（先说清楚，免得被当成事前设计）

**这一份是实现同步产出的设计记录，不是实现之前的 UX 初稿。**

`control/rules/ux-design-workflow.md` 要求界面实现前先出初稿、单独成一个提交。本次任务由用户以
「启动 app dev，我实时查看进展」的方式驱动，实现与验证是同一个回路里跑的，因此**没有
先于实现的初稿提交**。按该规则「存量补录」一节的要求，这里如实标注：

- 状态：**补录设计记录**（不是初稿，不冒充事前确认）；
- 图片来源：改造后由 `app.html` 整壳预览与 `gallery.html` 组件总览真实渲染截图；
- 未完成项：**逐屏对照验收尚未做**，窄窗口（430px）与键盘焦点走查尚未做，见 `tasks.md`。

用户在实现过程中确认过的决策只有一条：**主操作色保持中性**（见 `proposal.md` 第二节）。
其余均为按 HIG 与既有裁决推导的实现决定，未经用户逐条确认。

## 屏幕

### S0-V2 应用壳 · 材质增强初稿

![S0-V2 应用壳材质增强初稿](assets/material-depth-v2.png)

版本 v2 · 2026-09-15 · 状态：**初稿／待实现验收** · 设计源：`assets/material-depth-v2.html`

这版针对 v1 与当前真机截图里“材质存在于 CSS、却读成灰板”的问题，只改三件事：

1. **窗口底从均匀纯色改成可折射的中性光场。** 光场仍从既有语义 token 派生，不增加品牌色，
   但明暗差足够让半透明表面真的有东西可折射。
2. **侧栏、输入坞和浮层共享同一光源。** 左上接光，右侧与下沿背光，外投影只朝远离光源的
   方向落；不再用一圈均匀描边冒充厚度。
3. **内容区继续是实底工作纸。** 增强的是 UI 层与内容层的分离，不把正文、表格和卡片玻璃化。

交互与信息架构不变。静止态靠材质边缘与高度分层；按下仍使用受触发光与 3% 形变；
`prefers-reduced-transparency` 下退回近不透明表面，`prefers-reduced-motion` 下撤掉形变。

#### S0-V2 实现验收

![S0-V2 亮色实现验收](assets/material-depth-v2-implemented-light.png)

![S0-V2 暗色实现验收](assets/material-depth-v2-implemented-dark.png)

来源：`app.html?conversation=1` 的真实 `App`、真实组件与真实 CSS；浏览器预览不提供
`NSVisualEffectView`，因此两张图同时验证了系统材质不可见时的中性光场降级。亮色档的
输入坞现在能独立读出镜面受光与高度；暗色档保持纯黑内容底，只让 UI 层浮起。

#### S0-V2.1 用户复核后的收口标准（表面光学已由 V2.2 替代）

用户复核 V2 实装后指出两处未达到初稿：亮色表面仍读成均匀白板，暗色侧栏与内容区之间
缺少右边界。本轮不改布局与信息层级，只把实现校准到以下可观察标准：

1. **亮色材质不能只靠外投影成立。** 即使下面是接近白色的内容底，材质表面自身也必须能
   看出左上受光、右下背光的连续明暗差；输入坞、侧栏和浮层共用同一方向。
2. **暗色侧栏保留真实的 1px 右分隔线。** 分隔线由 `border-right` 单独承担，并与“设置”
   按钮上方的分隔线共用 `--border`；不再同时用 inset 阴影重复画缝。
3. **降级语义不变。** 减少透明度时仍可保留表面明暗，但不能让正文从背后透出；提高对比度
   时边界继续优先于光学折射。

#### S0-V2.2 光学纠偏

用户在真实应用中复核后确认：V2.1 为了让浅色材质“看得见”，在表面叠加的固定斜向明暗带
过强，配合远距离大模糊阴影后读成白色渐变塑料，不像 Liquid Glass。对照 Apple HIG 的
regular Liquid Glass 与 WWDC25 的 lensing 说明，本轮采用以下纠偏：

1. **背景决定表面，边缘定义形体。** 删除横跨整块表面的固定斜向色带；表面只保留极弱的
   顶缘环境高光，主体视觉来自半透明 tint、背景模糊、饱和度和亮度调整。
2. **折射集中在边缘。** 顶缘高光、底缘背光和左右弱反射继续由 inset lensing 表达，避免
   用一块内部渐变假装折射。
3. **阴影贴近材质。** 输入坞与浮层使用短距离接触影加一层低浓度环境影；去掉 `22px / 52px`
   的远投影，尺寸较大的材质可以更深，但不能出现第二块灰色轮廓。
4. **regular 而非 clear。** 输入坞、菜单和侧栏承载文字，按 HIG 采用更稳的 regular 语义；
   不追求媒体背景上 clear glass 的高透效果。

依据：[HIG Materials](https://developer.apple.com/design/human-interface-guidelines/materials) 与
[Meet Liquid Glass](https://developer.apple.com/videos/play/wwdc2025/219/)。当前 WebView 使用
`backdrop-filter` 与边缘 inset 近似 regular glass，并不具备原生 `NSGlassEffectView` 的实时
折射能力；不能把固定表面渐变当成已实现真实 lensing。

![S0-V2.2 亮色光学纠偏验收](assets/material-depth-v2.2-light.png)

![S0-V2.2 暗色光学纠偏验收](assets/material-depth-v2.2-dark.png)

### S1 应用壳 · 亮色

![S1 应用壳 亮色](assets/S1-shell-light.png)

版本 v1 · 2026-09-15 · 状态：补录设计记录 · 来源：`http://localhost:5173/app.html` 真实渲染

读得出来的三件事：

1. **两块面板浮在同一片底上。** 这是 v1 的 inset 形态，已由 S0-V2 的贴边侧栏方案替代；
   保留本图作为演进记录，不再作为当前壳层验收依据。
2. **一屏只有一个实心底**：右下角的发送钮。其余控件靠内容、hover 与焦点表达可操作性。
3. **滚动边缘效果**：代码块往下到输入坞之间有一段溶解，说明「UI 与内容在这儿交界」，
   而不是画一条常驻分隔线。「回到最新」那颗按钮浮在这层溶解之上。

### S2 应用壳 · 暗色

![S2 应用壳 暗色](assets/S2-shell-dark.png)

版本 v1 · 2026-09-15 · 状态：补录设计记录 · 来源：同上，`?scheme=dark`

**暗色的底归零到纯黑**，与系统一致，OLED 上的对比也更干净。两块面板靠 `--card`（11%）
从黑底上浮起来——`--workspace-surface` 在暗色档因此改成 `var(--card)`：
继续取 `--background` 的话读区与底同色，浮起来那一层当场消失，留白变成四条黑缝。

发送钮在暗色档翻成实心白，仍然是这一屏唯一的实心底。

### S3 消息卡片 · 亮色

![S3 消息卡片](assets/S3-cards-light.png)

版本 v1 · 2026-09-15 · 状态：补录设计记录 · 来源：`http://localhost:5173/gallery.html`

卡片档从 12px 抬到 14px，mention 芯片与状态徽章跟着档位走。
「思考中 / 待确认 / 执行失败」三态**在颜色之外各有文字**，状态不只靠颜色表达。

## 几何：五档与同心律

| 档                 | 值   | 用在哪                         |
| ------------------ | ---- | ------------------------------ |
| `--radius-chip`    | 8px  | 芯片、标签、小方块、菜单项     |
| `--radius-control` | 10px | 按钮、输入框、提示条           |
| `--radius-card`    | 14px | 卡片                           |
| `--radius-panel`   | 18px | 面板、侧栏、读区、浮层         |
| `--radius-modal`   | 20px | 对话框——这一刻唯一在前台的东西 |

各档相差 4px，等于最小一档内边距，于是 `inner = outer − padding` 天然成立。

**存量收编**：48 处写死的圆角按用途映射到档位（6/8→chip，10→control，12→card，16→panel）。
2px / 3px / 5px 不动，那是热力格与进度条一类的微标记，不属于容器档位；999px 另有 `--radius-pill`。

## 控件五档

| 档     | 高度 | 圆角     | 用在哪                     |
| ------ | ---- | -------- | -------------------------- |
| mini   | 22px | chip     | 表格内联                   |
| small  | 28px | chip     | 检查器、密集工具条         |
| medium | 32px | control  | 默认档                     |
| large  | 40px | **胶囊** | 页面主操作、导航行         |
| xlarge | 48px | **胶囊** | 空态与引导页里唯一那颗按钮 |

**胶囊只给 large 与 xlarge。** HIG 说胶囊几何天然支持同心、系统里到处是它，
但同一段也说了：高密度桌面环境里胶囊只留给突出操作。mini–medium 要挤进检查器与列表行。

X-Large 由 `data-size="xlarge"` 显式标注，不靠尺寸猜——猜的结果是同一页两颗按钮一高一矮。

命中区与可视高度分开：**指针 32、触摸 44**，可视可以更小，靠内边距补足。

## 材质：三层叠加，缺一不可

```
底色 tint（随亮暗档取值）
+ 顶部高光（接住光）
+ 暗边（背光，建立分离）
```

少了暗边，一块玻璃读起来只是「描了边的矩形」。三层写在 `--material-shadow` 里，
配 `--material-surface` 与 `--material-filter` 一起用。

**边界**：只有 UI 层接这一组——浮层、菜单、气泡、提示、对话框、侧栏、输入坞。
卡片、列表、表格、转录正文一个都不接。

**绝不玻璃叠玻璃**：菜单项、选项行坐在材质上时用填充与透明度，`backdrop-filter: none`。

### 特异性：为什么材质规则写 `:root` 前缀

antd 6 经 `@ant-design/cssinjs` 注入的规则形如 `:where(.css-hash).ant-dropdown-menu`
——`:where()` 记 0，类名记一档，合计 **0-1-0**。静态样式表若也写 0-1-0，同级之下谁后进谁赢，
而运行时注入**总在**静态 CSS 之后，于是一条都赢不了。`:root` 前缀取到 0-2-0，稳定压过。

## 滚动边缘效果：为什么是覆盖层不是遮罩

实现在 `layout.module.css` 的 `[data-main='transcript'] .stage::after`。

`mask-image` 会裁掉整个滚动容器的合成结果，转录里那些钉住的行（sticky 的日期分隔与工具行）
会跟着被裁；覆盖层只叠一层渐变，钉住的东西照常工作。`pointer-events: none` 保证它不吃点击。

高度跟着 `--dock-height` 走（坞自己量的实测值），与转录正文那条 `padding-bottom` 同源。
`z-index: 1` 而不是 `--z-raised`——后者会连「回到最新」那颗按钮一起盖住，而那颗按钮
正是要浮在这层溶解之上的东西。

**没有立通用工具类**：滚动边缘要贴着具体那一层浮层的高度走，而高度是各处自己量的，
一个通用类给不出。需要第二处时照这条写，不在主题层立一个没有消费者的抽象。

## 无障碍：三个系统开关

| 设置                           | 界面表现                                                                 |
| ------------------------------ | ------------------------------------------------------------------------ |
| `prefers-reduced-transparency` | `--material-alpha` 提到 0.98、`--material-blur` 归零、`saturate` 归 100% |
| `prefers-contrast: more`       | 边界交给描边（`--border` 提一档），材质退到几乎不透明                    |
| `prefers-reduced-motion`       | 浮层动画降到 0.01ms                                                      |

**降低透明度那条必须 alpha 与 blur 一起走。** 只关模糊而保留半透明会更糟：
模糊本来还能把背后糊成一片色块，关掉之后正文直接压在背后内容上，
**比不理会这条偏好更难读**。这是上一版玻璃实现踩过的坑（原文件注释记着），照搬教训。

## 已知偏差与欠账

- **逐屏对照验收没做**：只验了应用壳与消息卡片两屏，设置、模型、技能目录、诊断、
  MCP、连接器、安全这几页只经过 token 层自动跟随，没有逐页看过。
- **窄窗口（430px）与键盘焦点走查没做。**
- **`@topos/ui` 里 `composer-menu.module.css` 的两处圆角**随收编一起改了，
  该包的其它消费者（如果有）未逐一回归。
- 暗色档下侧栏材质与读区实底的明度差偏小，浮起感弱于亮色档；未调整。

## 液态玻璃整套撤销（2026-09-16，用户拍板）

上面「材质」「无障碍」两节描述的那套东西**已经不在代码里了**。这一节记的是撤销本身，
以及撤销时挖出来的两条真缺陷——后者比撤销更值得读。

### 起因

用户两句话：「去掉发光材质、液态玻璃的 css，现在 tooltip 等受到影响了」，以及随后的
「系统的也改」。

### 提示条是怎么被改坏的——三处叠加，不是一处

量出来的样子：亮色档底 `rgb(255,255,255)`、字 `rgb(26,26,30)`、外带 1px 边，提示条成了
一张**小白卡片**贴在白页面上；暗色档底 `rgb(26,26,30)`，与页面背景**逐值相同**，等于
看不见。三处各改了一刀：

1. `ui-material.css` 把它当成「最薄的那一档玻璃」，铺了描边 + `--material-thin-background`
   - `--material-thin-shadow`；
2. `opaque-surfaces.css`（那份专门用来**取消**玻璃的覆盖层）把 `.ant-tooltip-container`
   一并按「浮层表面」处理，还硬写了 `color: hsl(var(--foreground))`；
3. **底色的真正出处是 `antd-theme.ts`**：`colorBgSpotlight: surface.card` +
   `colorTextLightSolid: surface.foreground`。前两处删完之后边框没了、底还是白的。

根子上是一次**分类错误**：提示条是这一屏唯一刻意反色的浮层，它靠与底下界面相反的明度
把自己拔出来，不靠一圈边加一层影。把它归进「和别的浮层同一种表面」，等于把它唯一的
分离手段拿走，再补两样补不回来的东西。三处都撤掉，整个交还给 antd 的 `colorBgSpotlight`。

### 两份互相抵消的样式表

撤之前的实际状态是：`tokens.css` 里一整套玻璃定义 + `opaque-surfaces.css` 压在最后把
`--material-*-filter` 全部置 `none`、表面换回实色。**也就是说屏幕上早就没有玻璃了**，
仓库里留着的是一套没有消费者的定义，加一份专门用来取消它的覆盖层。两份互相抵消的样式表
是最难读的那种代码：改任何一边都看不出效果，而它们合起来还顺手改坏了提示条。

### 受触发光留下的一笔账（这条与玻璃无关，别跟着一起忘）

那层光要求宿主是定位元素，于是配了一条 `:root [data-glow] { position: relative }`。
它是 **(0,2,0)，压得过 CSS Module 里任何一条单类名选择器 (0,1,0)**——于是每个自带
`position: absolute` 的控件在被按下的那一瞬间都会被改成 `relative`、当场掉回文档流：
`pointerdown` 时它跳走，`pointerup` 落在别的元素上，浏览器按「按下与抬起不在同一个元素」
把 `click` 重定向到共同祖先，**那个按钮点不动**，而控制台一声不吭。

真机实测（1440×900，团队活动那枚徽章）：按下前在 (1388, 74) 36×36，按下时跳到
(222, 881) 144×35。扫过六条路由，至少三类控件中招：团队活动徽章、「回到最新」那颗钮、
列表行上的行内动作钮。

**教训与这层光本身无关**：全局属性选择器一旦碰 `position` / `display` 这类布局属性，
它的权重就足以改掉任何一个组件的排版，而那种改动没有任何一处会报错。

### 逐条撤了什么

**界面层（CSS 模拟的玻璃）**

- `tokens.css`：`--material-tint/alpha/blur/saturate/luminosity`、`--material-surface`、
  `--material-sheen`、`--material-lensing`、`--material-highlight/shade`、
  `--window-light-field`、`--modal-mask-filter`，以及暗色档对应的整块重定义。
- 所有 `backdrop-filter`（浮层、对话框、抽屉遮罩、命令面板、输入坞、回到最新、选择器、
  侧栏，共 9 处 18 行）。
- `opaque-surfaces.css` 整份删除。
- `window-focus.ts` + `App.tsx` 里那个 effect + `[data-window-focus='off']` 那档 token
  （「窗口失焦时整套材质后退」是材质自己的行为）。
- `prefers-reduced-transparency` 那档媒体查询整个撤掉——浮层的底已经是实色，那一档没有
  任何东西可调；留一个空壳会让下一个人以为这里还有一档没调好的降级。

**受触发光**

- `material-glow.ts`、它的用例、`App.tsx` 里的 effect、`ui-material.css` 里 `[data-glow]`
  全套规则（径向白光 `::after`、按钮 `scale(0.97)`、`[data-glow='near']`、暗色档降档、
  `[data-glow-anchor]`）。

**系统那一层**

- `apply_window_material`（`window-vibrancy` 给 `NSWindow` 铺 `NSVisualEffectView`
  `UnderWindowBackground`，再把 webview 背景设透明）与它的调用点。
- `Cargo.toml` 的 `window-vibrancy` 依赖（它仍作为 `tauri` 自己的传递依赖留在
  `Cargo.lock` 里，那是另一回事）。
- `tauri.conf.json` 的 `windowEffects` 与 **`transparent: true`**。这一条是安全问题不是
  审美问题：材质撤掉之后还留着透明窗口，一旦材质没铺上，透明区域直接露出黑色——用一个
  纯装饰的特性换来一条「起来是黑屏」的失败路径。
- `native_glass.rs` 与 `native-glass.m`：**它们本来就是孤儿**（没有 `mod`、没有构建脚本
  编译、没有命令注册），连同 `native-glass-protocol` 那两份探针一起删。
- app 侧的 `NativeGlassSurface` / `native-glass-document` / `native-glass-overlay` /
  `native-glass.css` / `NativePopupControls` 与它们的用例、gallery 预览页。这一套**从未
  接进产品**，只有预览页在用。

**随之不可达的分支**

- `@topos/ui` 的 `DocumentOverlay`：`NativeOverlayContext` / `NativeOverlayEnvironment`
  与跨文档挂载那条路（连同 `data-native-glass-x/y` 的位置补偿）。提供 context 的
  `NativeGlassSurface` 没了，写 `data-native-glass` 的地方也没了，那条路连一个提供方都
  不剩。留下的契约改成显式的一条：**锚点不在主文档里就什么都不挂**（而不是悄悄挂到主
  文档上，那样浮层会飘在一个与触发器毫无关系的位置），并有用例守着。
- `@topos/ui` 的 `menu-float.ts` 里给浮层子文档算裁剪框的那条捷径。

### 留下来的 `--material-*` 是什么

`--material-edge / -background / -shadow`（含 thin/thick 与 `-over-content`）现在是**普通
的浮层表面**：底取 `--card`、边取 `--border`、影取 `--shadow-lg/md`，与材质无关。

**名字保留是一次刻意的取舍**：六处模块样式引着它们（命令面板、输入坞、回到最新、选择器、
侧栏、弹窗），改名会把「删掉一层视觉效果」扩成一次跨文件重命名，那是两件事。代价是名字
在说一件已经不成立的事，因此记在这里。

### 顺手修掉的一个真 bug

`layout.module.css` 里那条只给暗色档的 `box-shadow: var(--material-lensing)`：材质撤掉后
它指向一个不存在的 token，整条规则只剩一个作用——**把上面那条基础规则的投影顶掉**，
暗色档侧栏一点投影都没有。删掉，两档共用同一条。

它当初是怎么坏的也一并记下：它与 `html[data-bg-image='on']` 那条**同为 (0,3,1)**，
只因排得更靠后就把壁纸那一档顶掉了。同权重的两条规则谁在后面谁赢——这是本轮第三次栽在
这件事上。

### 这一节撤销掉上面哪几段

上面「材质」一节与「无障碍」表里 `prefers-reduced-transparency` / `prefers-contrast` 那
两行描述的取值**已经不成立**；`prefers-reduced-motion` 那一行仍然成立。两节没有就地改写，
是为了让「当时定成什么样」与「后来为什么撤」都留得住。

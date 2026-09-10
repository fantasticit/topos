# 「液态玻璃」内置风格改造 · UX 初稿

| 项目 | 值 |
| --- | --- |
| 版本 | v1 |
| 日期 | 2026-09-10 |
| 状态 | **已确认**（用户于 2026-09-10 确认，三个待定项均原样采纳） |
| 设计源 | `assets/prototype.html` + `assets/after.css`（渲染脚本 `assets/render-ux.mjs`） |
| 影响范围 | `packages/topos-app/src/shared/theme/liquid-glass.css` 的 token 层 |

## 一、这次改的是什么

用户要的是「深色渐变背景上叠半透明面板，配合背景模糊与细描边」。这四条在仓库里**已经有了**——
内置风格「液态玻璃」（`native-liquid-glass`，定义在 `packages/topos-app/src/shared/theme/skin.ts:91`，
材质在 `liquid-glass.css`）逐条命中：

| 要求 | 现状实现 | 位置 |
| --- | --- | --- |
| 深色渐变背景 | 两团 `radial-gradient` 光斑叠 `linear-gradient(145deg, …)` | `liquid-glass.css:35-39` |
| 半透明面板 | `--glass-surface` 三档 `0.56 / 0.38 / 0.76` | `liquid-glass.css:13-15` |
| 背景模糊 | `blur(24px) saturate(142%)`，强档 `blur(32px)` | `liquid-glass.css:19-20` |
| 细描边 | `--glass-edge` 配 `1px solid` | `liquid-glass.css:16` |

因此本 change **不新增风格，改造现有那一个**（用户在 2026-09-10 的选择）。改造动机不是「换个好看的」，
而是现状身上有四条站不住的地方，逐条见下。

**改造全部落在 token 层，不动一处结构规则。** 这一点由设计源自证：`after.css` 只在原型页
`data-variant='after'` 时压在**真实的** `liquid-glass.css` 之上，改的全是自定义属性，
而 S-02 / S-04 就是这么渲染出来的。

## 二、四条改造

### 1. 修亮色渐变的硬编码（缺陷，非偏好）

现状 `liquid-glass.css:38`：

```css
linear-gradient(145deg, hsl(258 44% 11%), hsl(var(--glass-canvas)) 58%, hsl(286 42% 10%))
```

三站里**只有中间一站走变量**，两端是写死的深色字面量。亮色覆盖块
（`liquid-glass.css:42-52`）把 `--glass-canvas` 换成 `266 45% 91%`，却够不着那两端，
于是亮色模式的背景是「左上近黑深紫 → 中间浅带 → 右下深紫」的对角带（S-03 四周边缘可见；
去掉面板遮挡的探针图更直接）。

这正是 `rules/frontend-theming.md` 第 5 节第 1 条禁止的东西，出现在主题定义文件自己身上。

**方案**：渐变三站全部变量化，新增 `--glass-canvas-far` / `--glass-canvas-near`，亮暗各一套。

### 2. 降霓虹

`PRODUCT.md` 的 Brand Commitments 与 `DESIGN.md` 的「边界」各有一条：

> 避免消费级聊天产品、游戏化控制台、**霓虹科幻、装饰性玻璃拟态**和轻浮拟人化语言。
> 不用渐变文字、**装饰性玻璃拟态、霓虹**或游戏化元素。

现状是品紫极光 + 高饱和光斑，正踩在这条边界上。用户给的四条要求里也没有「霓虹」。

**方案**：极光 285° 品紫 → 258° 靛，饱和 76% → 38%；轨道色同理；两团光斑 opacity 0.38 → 0.22
（亮色 0.20）；`saturate()` 从 142%/155% 收到 118%/126%——模糊是为了分层，不是为了增艳。

### 3. 强调色与背景极光拆开（含一条无障碍缺陷）

现状**背景光斑与主按钮共用 `--glass-aurora`**。背景要弱、主操作要强，一个 token 满足不了两个
相反的要求：初稿第一轮把极光降饱和之后，主按钮跟着变闷，「需要一眼答出的那一处」反而最不显眼。

顺带查出一条硬缺陷：现状主按钮是 `linear-gradient(135deg, aurora, orbit)`，**白字对比度全程
只有 4.11–4.13:1，低于 WCAG AA 的 4.5:1**。而 `packages/topos-plugin-app-theme/src/check.ts:47`
正拿 4.5:1 这条线卡用户自定义主题——内置风格自己不达标。

**方案**：新增 `--glass-accent`，独立守对比度，主按钮改单色实底（顺带去掉一处装饰性渐变）。
明度按白字 4.5:1 反推：暗色 `258 60% 58%` 实测 **5.20:1**，亮色 `258 58% 50%` 实测 **7.28:1**。
选中态、焦点环、卡片 hover 边一并改用强调色。

### 4. 细描边做出厚度

现状四边等亮 1px + 一条顶部高光（`inset 0 1px 0`）。真实玻璃片的边缘上缘接光、下缘背光，
只有顶光没有底暗，读起来是「一个描了边的矩形」。

**方案**：新增 `--glass-shade`，`--glass-shadow` 改为「外阴影 + 顶部高光 + 底部暗边」三段。
效果在整屏图上看不出（各只有 1 个 CSS 像素），验收证据是 3 倍放大的
`ux-edge-before.png` / `ux-edge-after.png`。

## 三、屏幕

| 编号 | 内容 | 文件 |
| --- | --- | --- |
| S-01 | 现状 · 暗色 · 1440×900 | `assets/ux-before-dark.png` |
| S-02 | 方案 · 暗色 · 1440×900 | `assets/ux-after-dark.png` |
| S-03 | 现状 · 亮色 · 1440×900（背景两端硬编码深紫） | `assets/ux-before-light.png` |
| S-04 | 方案 · 亮色 · 1440×900 | `assets/ux-after-light.png` |
| S-05 | 方案 · 暗色 · 430px | `assets/ux-after-dark-430.png` |
| S-06 | 方案 · 亮色 · 430px | `assets/ux-after-light-430.png` |
| S-07 | 边缘厚度放大对照 · 3× | `assets/ux-edge-before.png` / `ux-edge-after.png` |
| — | 六屏合成对照总图 | `assets/ux-compare.png` |

![改造对照总图](assets/ux-compare.png)

## 四、交互约定

本次改造**不新增、不移除、不改变任何交互**，只换材质。与之相关的既有路径原样保留：

- **入口**：设置 → 外观 → 风格选择器里的「液态玻璃」一项（`ThemeCenter.tsx`）。风格清单、
  排序与名称不变。
- **切换**：选中后 `applyAppearance` 写 `data-native-style="liquid-glass"` 与 `data-glass="on"`
  （`appearance.ts:47-51`）；取消选择即回到所选的其它风格，无额外确认，无破坏性操作。
- **亮暗**：两套表面都给。`skin.ts:144` 那条注释记着不能只在 CSS 里换玻璃底——
  Ant Design 与正文颜色都从 `skinColorsForScheme` 派生的色板走，底变亮而色板仍是暗色版就会
  白字白底。本次两侧一起改。
- **降级**：`prefers-reduced-transparency: reduce` 时面板转不透明、`--glass-blur` 置 `none`
  （`liquid-glass.css:173-181`）；窄于 760px 时模糊半径下调。两条降级保持现有行为，
  新增的 `--glass-shade` 在降级态下仍成立（它是一条实色内阴影，不依赖透明度）。
- **空态 / 加载 / 错误 / 禁用**：均不改样式规则，继承 `tokens.css` 的语义 token。

## 五、验收映射

| 编号 | 行为场景 | 判据 |
| --- | --- | --- |
| A-1 | 亮色模式下选中「液态玻璃」 | 背景四角与中心同属浅色系，无深紫块；`liquid-glass.css` 内不再有裸色值字面量参与渐变 |
| A-2 | 暗色模式下选中「液态玻璃」 | 背景保持深色渐变与两团光斑，饱和度低于现状；面板可辨、层级清楚 |
| A-3 | 主按钮可读性 | 白字与按钮底对比度 ≥ 4.5:1，亮暗两态各测一次 |
| A-4 | 面板边缘 | 3× 放大下顶部高光与底部暗边同时可见 |
| A-5 | 窄窗口 430px | 亮暗两态材质成立，无横向滚动 |
| A-6 | 降低透明度偏好开启 | 面板转不透明、模糊关闭，文字对比度不低于常态 |
| A-7 | 其它四个内置风格与用户自定义主题 | 一律不受影响（改动全部在 `[data-native-style='liquid-glass']` 作用域内） |

亮/暗、窄窗口、长文本与键盘焦点按 `rules/ux-design-workflow.md` 第 4 条单独取证，
不并入行为单测。本次不新增文案、颜色或像素位置的单元测试断言。

## 六、确认结论

用户于 2026-09-10 审阅滑动对比（`assets/review.html`）后确认，三个待定项**均按方案原样采纳**：

1. **降霓虹的幅度** —— 采纳 76% → 38%。
2. **主按钮去渐变** —— 采纳单色实底。
3. **亮色画布深度** —— 采纳 91% → 88%。

确认之后方进入实现，实现细则见 `tasks.md` 第二节。

## 七、口子与边界

- 本 change **只碰 `liquid-glass.css` 的 token 层**，不碰 `tokens.css` 的语义色、不碰
  `skin.ts` 的色板（`LIQUID_GLASS_SKIN.colors` 与 `LIQUID_GLASS_LIGHT_COLORS` 是喂给
  Ant Design 与正文的四通道，与玻璃材质是两件事）。若确认后发现强调色需要同步到色板，
  再单独记一条。
- `@topos/plugin-app-theme` 的用户主题（`origin: 'user'`）**表达不了玻璃**：清单只有四个
  不透明六位 hex，没有 alpha、渐变、模糊半径与描边宽度，且 `data-native-style` 只在
  `origin === 'native'` 时写入（`appearance.ts:64-69`）。让用户主题也能做玻璃是另一个量级的
  工作（要扩 schema 与落盘格式），**不在本 change 范围内**。

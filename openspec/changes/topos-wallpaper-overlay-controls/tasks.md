# 任务

## 0. UX 初稿与 spec

- [x] 初稿 S1 存进 `assets/`（PNG + 可打开的 HTML 源），在 `design.md` 与
      `specs/appearance/spec.md` 里引用，标了编号、版本、日期、状态与设计源。
- [x] 交互约定（入口、缺省态、空态、取消路径、键盘、状态判据不只靠颜色）写进 design。
- [x] 验收映射（屏幕编号 → 行为场景 → 用例）写进 design。
- [x] **本节与实现分开提交，且排在实现之前**（本 change 是第一个提交）。

> **初稿的来历如实记着**：S1 由本轮任务的发起方在实现开工前画好并交给实现者，
> 仓库里这一份是原图拷贝。**第三行按 design 决定三改过**（「面板透明度」→
> 「面板不透明度」，方向跟着翻），改的理由写在那一节里。

## 1. 协议与校验（`@topos/plugin-app-theme`）

- [x] Red：`test/schema.test.ts` 新增「壁纸叠加」一组（7 条）。
      **第一轮 Red 是假的**——只断言「消息里含这个键名」的那几条在加字段之前就是绿的
      （那时的回答是「heroComposition 里没有 maskColor 这一项」，同样含着这个词）。
      断言改成落在闸的那句话上（`0 到 1` / `不是能认的颜色` / `不收透明度`）之后，
      7 条全红。
- [x] Green：`HeroComposition` 加三格；`COMPOSITION_KEYS` 加三个键；
      `heroCompositionProblem` 拆出 `compositionEntryProblem`——**两个浓度与焦点走同一道
      0~1，遮罩颜色交给 `colorProblem`，一条判定都没新写**。
- [x] `pickComposition` 归一遮罩颜色（`normalizeColor`），与 `pickTones` 同一条理由：
      盘上那个值一路走到界面的 `hexToChannel`，那一层只认六位。
- [x] Wire：`theme_save` 的入参模式说出这三格 + 一条用例守着
      （`tools-extras.test.ts`）——**一个模型看不见的字段与没有这个字段是同一件事**。

## 2. 宿主存取（`@topos/host`）

- [x] **一行代码都没改**：`storedSkinOf` 先判（`skinDraftProblem`）再挑
      （`pickThemeExtras`），两件事的规矩都由插件那一份说了算。
- [x] Red → Green：`control-desktop-rpc.test.ts` 补三条——两条拒绝（越界浓度、
      带透明度的颜色，且**逐字等于插件那一句**），一条端到端落盘 + 归一。
      补这几条的理由：哪天有人把那一句挑改回手工枚举，用户拖完滑块屏幕上变了、
      盘上一个字没记，而宿主这一侧不会有任何东西红。

## 3. 界面解析（`@topos/app`）

- [x] Red → Green：`asComposition` 逐格挑三格（`appearance-sync.test.ts` 新增 4 条）。
      **越界照收**（判越界的是宿主那一侧，这里再写一遍就是两份实现然后漂移）；
      **`NaN` 与认不出写法的颜色当没给**——那一道守的是「这一层不许炸」，
      判据用的是 `isChannelHex`，与 `hexToChannel` 同一条正则。
- [x] Red → Green：`snapshotKey` 拼进 `heroComposition`。**Red 是真的**：三条
      「只改壁纸叠加也要记到盘上」全红在 `expected 0 to be greater than 0`——
      同一套皮肤 id 不变，那次改动被当成重复跳过。

## 4. 落地与界面（`@topos/app`）

- [x] `shared/theme/wallpaper-overlay.ts`：缺省表、`resolveOverlay`（逐格补）、
      `overlayProperties`（两层各自判「设过没有」）、`applyOverlay`（写与撤）。
- [x] `tokens.css`：拆出 `--surface-veil-opacity: 52%`，`--surface-veil` 引用它。
      **式子仍旧只有一条**——`hsl(var(--card) / N%)` 会整条作废且不报错。
      `--bg-mask` 的两条声明**一个字没动**。
- [x] `appearance.ts`：壁纸分支写、非壁纸分支撤。
- [x] `use-live-overlay.ts`：拖动只预览、松手才提交；只交用户动过的那几格；
      焦点原样带走；外面变了草稿跟上。
- [x] `WallpaperOverlay.tsx` + `theme-center.module.css` 两个类：那一节。
- [x] Wire：`ThemeCenter` 里真的挂上了（有用例从手柄一路走到 `dispatch`）。

## 5. 既有对比度用例：改成守缺省，不放宽

- [x] `wallpaper-surfaces.test.ts`：`surfaceOpacityOf` 改成**把值里嵌着的 `var()` 也
      展开**。不改的话 `opacityOf` 匹配不到百分比、回落成「实色」，下半段那两条判据会
      拿着 1.0 去算而全绿——**实测十五条里只有一条红了**，另两条判据被静默架空。
- [x] 新增一条「这几条守的是缺省那一档」：把 `OPACITY` 与 `--bg-mask` 逐位钉到
      `DEFAULT_OVERLAY` 上，同时把界面那份缺省与样式表这份对上账。
- [x] 文件头写清楚**可调之后这份用例守的是什么**（缺省，一个数都没动）。
- [x] `sidebar-dim-contrast.test.ts`：**一个字都没改**。核对下来它读的是
      `--sidebar-surface` / `--hover-bg` / `--active-bg` 与徽章填充，
      **既不读 `--bg-mask` 也不读 `--surface-veil`**，本轮改动够不到它。
      （任务书里说它「照着 52% 算」，实测不是。）

## 已知口子

- **取色器从面板一路到 `dispatch` 没有自动化用例**（design 决定六）。antd 的取色面板在
  jsdom 里不进 DOM，面板内拖动还要靠 `getBoundingClientRect`。判定收成了一份
  （`useLiveOverlay`），取色那条钉在 hook 那一层，端到端由实机截图兜底。
- **叠加只对 `origin === 'user'` 的皮肤落得了盘**（`pushAppearance` 那道 `if`）。
  今天所有带壁纸的皮肤都是这一类（`asSkin` 把宿主列出来的每一份都读成 `user`），
  但哪天有了「自带壁纸的内置主题」，这一格要跟着想一遍。
- **预览写下的 CSS 变量在未提交时不会自己撤。** 每一次交互都以
  `onChangeComplete` 收尾，所以正常路径上走不到；真要走到（例如拖动中途组件被卸载），
  下一次 `applyAppearance` 会把它盖回去。没有为此加一条清理 effect——那会在正常路径上
  制造一次多余的样式写入。
- **对比度读数没做**（design 决定四）。用户可以把面板不透明度拉到 0，那时正文读不动，
  界面上不会有任何提示。

# 设计：Windows 恢复侧栏实色

裁决来源：**用户 2026-10-30「Windows 恢复侧边栏实体背景色」**，范围 Windows 全系（11 与 10），macOS 不变。
推翻的原文与出处见 `proposal.md`「推翻了哪条裁决」。

## UX 初稿（WS-01，v1，2026-10-30，状态：用户已确认（2026-10-30））

设计源：[windows-solid-sidebar-v1.html](assets/windows-solid-sidebar-v1.html)。产品表面全部读真实
`packages/topos-app/src/shared/theme/tokens.css`，由无头 Chrome 以 `?scheme=light|dark` 各渲染一张。
「修改前」那格的桌面渐变与模糊是**模拟的操作系统层**，只说明「侧栏透出桌面」；图上标注「按用户 2026-10-30 裁决落图」。
图与源 HTML 上的「初稿，待用户确认」是落图当时的状态，保留原样不重绘；确认状态以本节标题为准。

![WS-01 亮色初稿](assets/windows-solid-sidebar-v1-light.png)

![WS-01 暗色初稿](assets/windows-solid-sidebar-v1-dark.png)

- **WS-01a 主窗口**：Windows 11 与 Windows 10 相同——窗口不透明，标题栏与侧栏同为一层实色窗口底
  （沿用 `topos-windows-titlebar-surface` WT-01 v1，已有规则，本 change 不改样式）；唯一框架线仍在正文工作面。
- **WS-01b 设置「外观」**：没有侧栏透明效果的窗口里，「降低侧栏透明度」整行不出现。

## 用户裁决（2026-10-30，确认初稿时一并给出）

1. **WS-01 v1 初稿确认**，按图实现。
2. **本次一并修 Windows 暗色启动白闪。** 窗口改成实色、`backgroundColor` 定值 `#F1F1F3` 之后，暗色档启动会先闪一帧
   浅色窗口底。修法方向：壳在创建窗口时按应用外观偏好设定窗口底色——建窗前拿得到用户在应用里的选择（亮 / 暗 /
   跟随系统）就以它为准，拿不到就按系统偏好。只改 Windows（macOS 走透明材质不受影响）；Linux 能顺手用同一机制修
   就写进 design，但不扩大到需要另做验收的程度。不改界面；底色取值与 `frontend-theming` 规定的颜色真相对齐，
   Rust 侧若必须有字面量，用例断言它与 token 文件同值。实现记录随实现提交补在下文「暗色启动白闪（裁决 2）」。

## 交互约定

- 入口：无新入口。WS-01a 是主窗口常态；WS-01b 在设置弹窗「外观」栏目末尾。
- 加载：能力位查询期间 `data-translucency=pending`，CSS 只在 `native` 时透明，所以按实色绘制，不会先透后实。
- 失败 / 降级：Windows 上没有「材质安装失败」这条路了——壳根本不申请材质。macOS 材质安装失败时与
  Windows 同为实色，且同样不出现那一行。
- 主题：亮 / 暗 / 跟随系统切换只改 token，标题栏与侧栏一起变（WT-01 已覆盖）。
- 窄窗口（≤ 760px 侧栏自动收起）：标题栏仍读侧栏底 token，与现状相同。
- 键盘：WS-01b 少了一个**本就不可聚焦**的禁用开关，焦点顺序中其余控件不变。

## 改法（最小、可回退）

### 壳（`packages/topos-desktop/src-tauri`）

1. **判定只有一处**：`lib.rs` 新增平台无关的纯函数 `sidebar_material_for(os) -> SidebarMaterial`，
   `"macos"` → `Native`，其余（含 `"windows"`）→ `Solid`。`install_native_material` 先问它，`Solid` 时**直接返回
   false，不取窗口、不调任何材质 API**；只有 `Native` 才进入各平台的 `apply_native_material`。三个平台的
   `install_native_material` 因此合成一个，平台差异只剩 `apply_native_material` 的 cfg 分支。
   `cargo test` 在 macOS 上就能测到这个判定（Windows 目标的 `native-material-windows.rs` 在本机编不了）。
2. **窗口不透明**：`tauri.windows.conf.json` 回到 `transparent: false`，`backgroundColor` 与主配置同为亮色档
   `--background`（`#F1F1F3`）。只改壳判定而窗口仍透明，会在 WebView2 首帧前露出桌面（「CSS 实色但窗口仍透」）；
   只改窗口而壳仍申请材质，能力位会报 true，网页按透明侧栏绘制，侧栏变成半透明色压在不透明窗口底上——两格必须一起改。
3. **保留 `native-material-windows.rs`**：实现与系统调用核对原样保留，`apply_native_material` 的 Windows 分支
   仍调用它，所以不是死代码。回退 = `sidebar_material_for` 加回 `"windows"` 一格 + Windows 窗口配置改回透明两格。
   壳建窗的底色（下一节 `create_main_window`）同样以 `sidebar_material_for` 为判据，判为原生材质时不覆盖配置底色，
   所以回退不必另改建窗（评审修订，见下一节实现第 2 条）。

配置里的窗口底色是定值亮色；Windows 上它已不再决定建窗底色——壳按外观偏好建窗，见下一节「暗色启动白闪（裁决 2）」。

### 暗色启动白闪（裁决 2）

**现象**：窗口不透明、`backgroundColor` 定值 `#F1F1F3` 之后，暗色档用户启动时窗口出现到 WebView 画出第一帧之间先见一帧浅色。
这正是 `topos-first-paint` 已知口子「第一层只治了一半」，#348 之前的 Windows 与 Linux 一直如此。

**外观偏好的来源与优先级**（调查结论）：

| 来源                                                          | 谁写                                                           | 壳建窗前读得到吗                     | 地位                           |
| ------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------ | ------------------------------ |
| `<数据根>/desktop/config.json` 的 `appearance`                | 宿主（`@topos/host` 的 `desktop-config.ts`），界面每次切换写回 | **读得到**（文件在 WebView 之外）    | **真相**                       |
| WebView `localStorage` 的 `topos.first-paint.v2`              | 界面（`first-paint.ts`），只在首轮拉取之后写                   | 读不到（WebView 数据目录）           | 上一次的绘制结果，不是真相     |
| 系统外观（`HKCU\...\Themes\Personalize` `AppsUseLightTheme`） | 操作系统                                                       | 读得到（`winreg` 已是 Windows 依赖） | 用户选「跟随系统」或没选过时用 |

`appearance` 里两格的口径与首帧预涂（`first-paint.js`）、界面同步（`appearance-sync.ts` → `reduceScheme`）一致：
`schemePreference` 为 `light` / `dark` 即用它，为 `system` 即跟随系统；没有 `schemePreference` 而有 `scheme`（只记了配色档的旧配置）
时 `scheme` 就是用户的选择；文件不在、损坏、取值不认识一律当作没选过、跟随系统；系统外观也读不到时取亮色档（即改动前的定值）。

**实现**：

1. `tauri.windows.conf.json` 的主窗口加 `create: false`。配置里的窗口在 `setup` 之前就已建好并显示，那时再改底色晚了一帧，所以必须由壳建。
2. `lib.rs` 的 `create_main_window`（仅 Windows）是 `setup` 第一步：取配置里 `main` 那一份 `WindowConfig` 原样
   `WebviewWindowBuilder::from_config`，只多一格 `background_color`（tauri 2.11.5 把它同时交给窗口层与 WebView 层）。
   数据根与连后台服务同一条解析（`data_root`：`TOPOS_HOME`，否则 `~/.topos`）。
   **这一格以 `sidebar_material_for` 为判据**（评审修订）：经纯函数 `main_window_background(material, opaque)` 取，
   判为实色才按偏好取不透明底（偏好也只在那时读），判为原生材质返回 `None`、不覆盖配置底色。否则回退 Windows 材质后，
   不透明的建窗底色会经 WebView 层盖住系统材质，而能力位照报 true——正是第 2 条警告的那种错误状态。
   判定由 `cargo test` 守；`create_main_window` 是 `cfg(windows)`，接线由 `window-background.test.ts` 按调用形状守。
3. `src-tauri/src/window_background.rs`：取色规则全在这里，平台无关、`cargo test` 在 macOS 上就测得到；只有读注册表的
   `system_scheme` 是 Windows 专属。
4. **颜色真相**：`frontend-theming` 规定的唯一入口是 `theme-palette.json` → `palette.generated.css`。Rust 拿不到 CSS，所以有
   `WINDOW_BACKGROUND_LIGHT = #F1F1F3` / `WINDOW_BACKGROUND_DARK = #000000` 两个字面量（两档 `--background`）；
   `test/window-background.test.ts` 逐档按 CSS Color 4 换算对账。壳抄的 `desktop/config.json` 目录名与文件名也由同一份用例
   与宿主的常量对账。

**范围**：

- 只改 Windows。macOS 走透明材质窗口，不受影响（它的窗口仍由 `tauri.macos.conf.json` 建）。
- **Linux 没改**，但同一机制能用：`window_background.rs` 的纯函数平台无关，用户在应用里明确选了亮 / 暗时可直接复用；
  「跟随系统」那一档在 Linux 上要读 xdg 桌面门户的 `org.freedesktop.appearance color-scheme`（或 GTK 设置），各桌面环境
  行为不一，需要单独的 Linux 真机验收，所以不在本次范围。
- 运行中切换配色不改原生窗口底色：WebView 已经画满窗口，原生底色只在建窗到首帧之间可见。拖动缩放时若 WebView2 跟不上、
  露出的是建窗时那一档——这是已知口子，记在 tasks。
- 界面不改。

### 网页（`packages/topos-app`）——不改

前端只认能力位（`native_material_status` → `data-translucency`），不推断平台。能力位为 false 时
`data-translucency=none`，`layout.module.css` 的实色档规则（`:not([data-translucency='native'])`）让标题栏与
侧栏同读 `--sidebar-surface`。按能力位写的 Windows 原生材质档规则保留——它们在 Windows 上已不会命中，
但删掉它们会让回退多一步、且不是本次裁决要求的；它们不按平台分支，也不会泄漏到 macOS（既有用例守着）。

### 设置项（`packages/topos-plugin-app-theme`）

「降低侧栏透明度」在没有原生材质的窗口里是一个**恒为禁用的开关**加一句原因
（TS-04 v2）。本 change 之后，所有 Windows 用户都会恒看到它，而它：

- 永远点不动——`ux-design-principles.md` §5.4「拿不到那一格就不摆那个按钮」；
- 那句「当前设备或窗口不支持侧栏透明效果」在 Windows 上**不再真实**：不是设备不支持，是产品决定不用；
- 没有任何可降低的东西——侧栏本来就是实色。

所以裁决为：**这一行只在 `translucencyAvailable` 为真时渲染**。判据仍只有一处（壳上报的能力位），
设置页不推断平台；顺带覆盖 Linux、浏览器与 macOS 材质安装失败。macOS 正常时这一行与现在完全相同。
已持久化的 `reduceTransparency` 值不清除——它在无材质窗口里本来就不起作用，日后能力恢复时仍按用户上次的选择。

## 验收映射

| 屏             | 行为场景                                                                                 | 用例                                                                                               |
| -------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| WS-01a         | Windows 侧栏判为实色，壳不申请材质；macOS 仍判原生材质；Linux 实色                       | `src-tauri/src/lib.rs` 单元测试（`cargo test`）                                                    |
| WS-01a         | Windows 窗口配置不透明，底色与主配置同为亮色档底色，其余字段完整复写                     | `packages/topos-desktop/test/window-chrome.test.ts`、`window-background.test.ts`                   |
| WS-01a 亮 / 暗 | 能力位为 false 时 Windows 标题栏与侧栏计算背景相等（同一 token）                         | `packages/topos-app/test/app/shell/shell-layout-preview.browser.test.ts`（WT-01 既有，继续生效）   |
| —              | Windows 规则不泄漏到 macOS                                                               | 同上「Windows 主体边界不泄漏到 macOS 单层框架」；macOS 窗口配置由 `window-background.test.ts` 守着 |
| WS-01b         | 无原生材质时没有「降低侧栏透明度」开关；有原生材质时开关可用                             | `packages/topos-plugin-app-theme/test/appearance-layout.browser.test.ts`                           |
| 裁决 2         | 暗色偏好建窗为暗色档；亮色或跟随系统亮为亮色档；读不到偏好退回系统外观；都读不到取亮色档 | `src-tauri/src/window_background.rs` 单元测试（`cargo test`）                                      |
| 裁决 2         | Rust 两档底色字面量与色板 `--background` 同值；配置位置与宿主同名；Windows 窗口由壳建    | `packages/topos-desktop/test/window-background.test.ts`、`window-chrome.test.ts`                   |

用例只比较计算背景是否相等、档位属性与控件是否存在，不断言具体色值或文案。

Windows 真机效果（窗口实际不透明、启动无透出、亮暗与窄窗）无法在本机验证，列为真机验收项。

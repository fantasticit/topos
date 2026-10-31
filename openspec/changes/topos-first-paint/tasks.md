# 任务

## 量

- [x] 逐帧量具：`test/first-paint-preview.{html,tsx}`，`<head>` 与 `index.html` 逐字
      相同（用例比对），宿主换成延迟可调的假桥。
- [x] 正式构建（`vite build` + preview）改前逐帧表；开发服那一份另跑一遍，确认
      「样式表到达之前那一小截画布白」是开发期特有（样式由 JS 注入），正式包里首帧
      晚于样式 15 毫秒，够不到屏幕。
- [x] 改后逐帧表，三种缓存状态各一遍（有 / 无 / 损坏）。
- [x] 侧栏留白与 sticky 祖先链实测（Chrome 1280×700）。

## 改

- [x] `public/first-paint.js`：首帧之前写 `data-scheme`；`index.html` 在 `<head>` 里
      同步加载它。
- [x] `src/app/bootstrap/first-paint.ts`：提示的读 / 写 / 退路，以及 `useFirstPaintHint`。
- [x] `initialState()` 的配色档取提示。
- [x] `src/app/bootstrap/use-plugin-nav.tsx`：首轮拉取之前按提示画插件入口，拉取一到
      换成宿主那份，并把屏幕上这一份记下来。
- [x] `src/app/shell/SidebarTaskLabel.tsx`：「正在载入工作区与任务」；`AppSidebar` 接
      `loading`（`!live.bootstrapped`），展开态节头与折栏浮层空态共用。
- [x] `tauri.conf.json` 补 `backgroundColor`，`@topos/desktop` 一份用例与 `tokens.css`
      对账。
- [x] 侧栏节头：两笔间距并成一笔（24px → 16px）、吸顶、不透明底。

## 用例

- [x] `test/app/bootstrap/first-paint.test.ts`（11 条）：读 / 写 / 键，含损坏、未知
      档位、存储抛异常。
- [x] `test/app/bootstrap/first-paint-boot.test.ts`（8 条）：引导脚本的行为与它与
      `index.html` / 量具页 / 存储键三处的契约。
- [x] `test/app/bootstrap/first-paint-seed.test.tsx`（7 条）：初始状态与侧栏入口的
      预涂、覆盖、回写。
- [x] `test/app/shell/sidebar-loading-counts.test.tsx`（3 条）：假空态。
- [x] `test/integration/first-paint.browser.test.ts`（4 条，真 Chromium 逐帧）。
- [x] `test/app/shell/sidebar-section-head.browser.test.ts`（4 条，真 Chromium）。
- [x] `packages/topos-desktop/test/window-background.test.ts`（1 条）。

## 已知口子

- **第一层（Tauri 原生窗口）只治了一半。** `backgroundColor` 是一个定值，取的是界面
  亮色档；暗色档用户在窗口出现到 WebView 画出第一帧之间仍有极短的一帧浅色。要清掉它
  得让壳自己把上一次的档位存在 WebView 之外（Rust 侧一个小文件），本轮不碰 Rust。
  **更新（2026-10-30，`topos-windows-solid-sidebar` 裁决 2）**：Windows 已清掉——不用另存小文件，
  壳在建窗前读宿主本来就写的 `<数据根>/desktop/config.json` 的外观偏好，跟随系统时读注册表，
  按偏好取亮 / 暗两档 `--background` 建窗（`src-tauri/src/window_background.rs`）。Linux 仍是定值亮色。
- **这一层没有在真窗口上验证过。** 浏览器量不到原生窗口层，只验到配置项存在、语义
  对得上、值与 `tokens.css` 的亮色档一致。
- **字体与字号没有进预涂。** 它们改的是排版而不是底色，晚到几百毫秒的观感代价小得多；
  真要加，加在同一份提示里即可，形状不变。
- **壁纸不进预涂**（几 MB 的 data URL），见 `proposal.md` 的 Non-goals。
- **插件入口的提示与「哪些能力块开着」不是同一件事**：提示记的是入口 id，而能力块的
  启停在宿主那边。两者只在首轮拉取那一窗口内可能不一致，拉取一到即对齐。

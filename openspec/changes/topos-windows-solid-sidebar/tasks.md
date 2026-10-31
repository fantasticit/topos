# 任务

## UX 初稿

- [x] WS-01 亮 / 暗初稿（真实 tokens.css + 无头 Chrome），标注「按用户 2026-10-30 裁决落图」，写入 design 与 spec；单独提交，早于实现提交。
- [x] 用户确认初稿（2026-10-30）；同时裁决本次一并修 Windows 暗色启动白闪（design「用户裁决」第 2 条）。

## 实现（Red → Green → Refactor → Wire）

- [x] Red：
  - `window-chrome.test.ts`「Windows 平台配置完整复写窗口……」改为只差 `decorations: false`；`window-background.test.ts`
    改为「只有 macOS 材质窗口启用透明背景……」（Windows `transparent: false`、底色等于主配置、`lib.rs` 经
    `sidebar_material_for(std::env::consts::OS)` 判定）。改前 2 条红。
  - `lib.rs` 新增 `windows_侧栏用实色不申请原生材质`、`macos_侧栏保留原生材质`、`linux_侧栏用实色` 三条 `cargo test`。
    **如实记录**：等 `prepare-bundle` 期间先写了实现，所以 cargo 的先红是事后把实现块换回 `HEAD` 版本、保留新用例复现的：
    编译失败（`cannot find function sidebar_material_for` / `cannot find type SidebarMaterial`，6 处）。
  - `appearance-layout.browser.test.ts`：无原生材质时「降低侧栏透明度」开关数量为 0。改前红 1 条（`expected 1 to be +0`）。
- [x] Green：`sidebar_material_for` 判定 + 三平台 `install_native_material` 合成一个、平台差异只剩 `apply_native_material`；
      `tauri.windows.conf.json` 改回 `transparent: false`、`backgroundColor: #F1F1F3`；设置项只在 `translucencyAvailable` 时渲染。
- [x] Wire：`install_native_material` 仍在 `setup` 里调用，判定在它的第一行；设置项走既有 `translucencyAvailable` 能力位，无新接线点。
      旧路径：Windows 的 `install_native_material` 与 macOS 版合并，`native-material-windows.rs` 作回退路径保留（经 `apply_native_material` 编译期引用）。
      `cargo xwin check --target x86_64-pc-windows-msvc` 通过（唯一告警是既有的 `system_preferences.rs` 未用变体）。
- [x] 变异检验（均逐字节还原，`cmp` 确认）：
  - Windows 窗口配置改回 `transparent: true` + `#00000000`：desktop vitest 红 2 条。
  - `sidebar_material_for` 对 `"windows"` 判 `Native`（壳仍申请材质）：`cargo test` 红 1 条；desktop vitest 0 条（它只看接线不看判定，符合预期）。
  - 删掉 `install_native_material` 里的判定（判定函数对、但没人问它）：desktop vitest 红 1 条；`cargo test` 0 条但出现两条 dead_code 告警。
  - 设置项恒渲染：浏览器用例红 1 条；设置项恒不渲染：红 1 条（macOS 有材质那一页找不到开关）。
  - `"macos"` 不再判 `Native`：`cargo test` 红 1 条（macOS 不受影响的守卫）。
- [x] 受影响测试、typecheck、lint、Sumi check（结果见交接与提交说明）。

## 裁决 2：Windows 暗色启动白闪（Red → Green → Refactor → Wire）

- [x] 来源调查：外观偏好的真相是宿主的 `<数据根>/desktop/config.json`（壳建窗前读得到）；`localStorage` 的首帧提示读不到也不是真相；
      跟随系统时读 `AppsUseLightTheme`。口径与 `first-paint.js` / `appearance-sync.ts` 一致（design「暗色启动白闪（裁决 2）」）。
- [x] Red：`window_background.rs` 8 条 `cargo test`，骨架恒取亮色档时红 6 条（亮色偏好与「都读不到取亮」两条按定义先绿）；
      `window-background.test.ts` 新增 3 条、`window-chrome.test.ts` 改 1 条，改前红 3 条（字面量对账那条因骨架已写对值而先绿，
      区分力由变异补证）。Refactor 中把读文件下沉到 `background_for_data_root` 并先补 1 条用例，改前红 1 条。
- [x] Green：`tauri.windows.conf.json` 主窗口 `create: false`；`create_main_window` 在 `setup` 第一步按偏好建窗。
- [x] Wire：`create_main_window(app)?` 在 `setup` 里（`cfg(target_os = "windows")`）；`cargo xwin check --target x86_64-pc-windows-msvc` 通过。
- [x] 变异检验（均逐字节还原，`cmp` 确认），见交接「第二棒」。

## 评审修订（Sumi 评审 r20261031025902374-38d588）

- [x] **回退说明与实现不符**（clean-code C1）：`create_main_window` 无条件设不透明 `background_color`（同时作用于 WebView 层），
      照「只改两处」回退后会盖住系统材质而能力位照报 true。修法是让说明成真，而不是把第三处写进说明：新增纯函数
      `main_window_background(material, opaque)`，建窗底色以 `sidebar_material_for` 为判据，判为原生材质返回 `None`、不覆盖配置底色，
      判为实色才按偏好取不透明底（偏好也只在那时读）。design「壳」第 3 条与「暗色启动白闪」实现第 2 条同步。
  - Red：`cargo test` 新增「判为原生材质时建窗不覆盖底色_判为实色时取不透明偏好底」，骨架恒覆盖时红 1 条；
    `window-background.test.ts` 建窗那条改为要求 `create_main_window` 唯一的 `background_color` 只吃判定结果，改前红 1 条。
  - 变异：原生材质也覆盖 → cargo 红 1；实色不覆盖 → cargo 红 1；建窗绕过判定直接设偏好底 → vitest 红 1；
    建窗判据写死为实色 → vitest 红 1。后两项本机 `cargo test` 测不到（`create_main_window` 是 `cfg(windows)`，macOS 上不编译），
    只能在源码层按调用形状守，如实记；Windows 目标由 `cargo xwin check` 证明编得过。
- [x] **`window-chrome.test.ts` 注释与断言不符**：注释说与主配置只差一格，断言还要求 `create: false`；注释改为两格并写明来由。
      纯注释，没有可变红的用例。
- [x] **「降低侧栏透明度」只测了缺席一态**（plugin-boundary 观察）：新增浏览器用例「有侧栏原生材质时出现且可用，切换后经宿主写回」——
      恰好一个、可用、点击后 `aria-checked` 翻到 true、补丁 `{ reduceTransparency: true }` 经宿主写回（夹具记录）。
      先红如实说明：实现本就正确，新用例直接绿；区分力靠变异补证——开关不接 `onChange` 时旧用例存活、新用例红 1；
      开关禁用 / 恒不渲染各红 1；恒渲染由缺席那条红 1。

## 已知口子

- 网页侧没有新增会变红的用例：前端只认能力位、不推断平台，Windows 实色由壳的能力位 false 驱动；
  「能力位 false → 标题栏与侧栏同一 token」由 WT-01 的既有浏览器用例守着（亮 / 暗），本次复跑通过。
- ~~窗口底色是定值亮色，暗色档用户首帧前可能见一帧浅色窗口底~~：Windows 已按裁决 2 修掉；Linux 仍是定值亮色（`topos-first-paint` 欠账）。
- 运行中切换配色不更新原生窗口底色；只在建窗到首帧之间可见，拖动缩放时 WebView2 跟不上才可能露出建窗那一档。
- 建窗走 `create_main_window` 的接线只有源码层用例（`window-background.test.ts` 按调用形状匹配）与交叉编译证据；
  `create_main_window` 本身是 `cfg(windows)`，本机 `cargo test` 测不到，变异「建窗不传数据根」只有那条源码层用例能杀。
- 本机无 Windows，以上全部是源码、配置与交叉编译层面的证据。

## 真机验收

- [ ] **待 Windows 真机（裁决 2）**：系统亮 + 应用选暗、系统暗 + 应用选亮、系统暗 + 跟随系统、全新安装（无 `desktop/config.json`）+ 系统暗，
      四种组合各录一段启动录屏，窗口出现那一帧底色与首帧同档、不闪浅色；带 `--background` 自启后从托盘拉起窗口正常。
- [ ] **待 Windows 11 与 Windows 10 真机**：亮、暗、窄窗各一张原生窗口截图（文件名带构建短 SHA）；启动瞬间不透出桌面；拖动、缩放窗口时侧栏不透；设置「外观」不出现「降低侧栏透明度」。
- [ ] macOS 真机回归：侧栏仍透明，「降低侧栏透明度」仍可用。

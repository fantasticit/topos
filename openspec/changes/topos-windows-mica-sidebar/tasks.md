# 任务

## UX 初稿

- [x] WM-01a/b/c 亮 / 暗初稿（真实 tokens + 无头 Chromium，系统层为模拟），写入 design 与 spec；单独提交，早于实现提交。
- [ ] 用户确认初稿。

## 实现（Red → Green → Refactor → Wire）

- [x] 壳：`window_material.rs` 纯函数 + `cargo test`（build 阈值、透明窗口与 Mica 恒等、回退色不透明、主题 → 明暗）。先以 `todo!()` 跑红 5/5，再实现转绿。
- [x] 壳：Windows 主窗口改由 `setup` 按 build 建窗（`create: false`）；`install_native_material` 加 Windows 分支；`set_window_theme` 后重设 Mica 明暗。
- [x] `Cargo.toml`：`window-vibrancy`、`windows-version` 加到 Windows 目标依赖。
- [x] 有意改 `window-background.test.ts`「macOS 材质窗口……其他平台保留实色基线」与 `window-chrome.test.ts`「Windows 平台配置完整复写窗口」，写明为什么。
- [x] 界面：Windows + 原生材质规则、降级规则；浏览器用例 6 条（材质亮 / 暗、手动降低亮 / 暗、更高对比度、不泄漏到 macOS），改前 3 条红（降级 3 条先天为绿，是守卫，变异里证明有区分力）。夹具加 `translucency` / `reduced` 两个参数。
- [x] 变异检验（均已逐字节还原）：
  - Rust：阈值 `>=`→`>` 红 1；`needs_transparent_window` 恒 true 红 1；回退色保留原 alpha 红 1；明暗取反红 1。
  - 配置：Windows `transparent: true` 红 2；去掉 `create: false` 红 2。
  - CSS：删材质规则红 3；材质规则漏掉标题栏红 2；删手动降低规则红 2；删系统降低媒体查询红 1；把材质规则挪到降级规则之后红 1（更高对比度那条）。
  - 杀不死的：`create_main_window` / `install` / `follow_theme` 的 Windows 运行行为——本机无 Windows，只有 `window-background.test.ts` 的源码包含检查与交叉类型检查，这不是行为证据。
- [x] `cargo xwin check --target x86_64-pc-windows-msvc` 通过（**只证明类型检查**；唯一警告 `system_preferences.rs` 为改动前既有）。
- [x] macOS 零变化：macOS 材质规则与 `install_native_material` macOS 分支一字未改；`cargo test` 97 过 2 忽略；`topos-desktop` vitest 150 过；`shell-layout-preview.browser.test.ts` 35 过（含全部 macOS 用例）。

## 真机验收

- [ ] **待用户在 Windows 11 真机验证**：Mica 亮 / 暗 / 窄窗截图；主题切换后 Mica 明暗跟随；「降低侧栏透明度」可用；拖动 / 缩放无卡顿、无露底；窗口阴影与边框正常。
- [ ] **待用户在 Windows 10 真机验证**：窗口实色、与改动前一致；开关禁用并显示原因。
- [ ] 待验证：系统「透明效果」关闭时 Mica 退实色，WebView2 是否映射 `prefers-reduced-transparency`。

## 已知口子

- `apply_mica` 不回报 DWM 的 HRESULT，「安装成功」只等于「系统版本支持」（见 design）。

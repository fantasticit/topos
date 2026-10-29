# 任务

## UX 初稿

- [x] WM-01a/b/c 亮 / 暗初稿（真实 tokens + 无头 Chromium，系统层为模拟），写入 design 与 spec；单独提交，早于实现提交。
- [ ] 用户确认初稿。

## 实现（Red → Green → Refactor → Wire）

- [ ] 壳：`window_material.rs` 纯函数 + `cargo test`（build 阈值、透明窗口与 Mica 恒等、回退色不透明、主题 → 明暗）。
- [ ] 壳：Windows 主窗口改由 `setup` 按 build 建窗（`create: false`）；`install_native_material` 加 Windows 分支；`set_window_theme` 后重设 Mica 明暗。
- [ ] `Cargo.toml`：`window-vibrancy`、`windows-version` 加到 Windows 目标依赖。
- [ ] 有意改 `window-background.test.ts`「macOS 材质窗口……其他平台保留实色基线」与 `window-chrome.test.ts`「Windows 平台配置完整复写窗口」，写明为什么。
- [ ] 界面：Windows + 原生材质规则、降级规则；浏览器用例。
- [ ] 变异检验并记录。
- [ ] `cargo xwin check --target x86_64-pc-windows-msvc` 通过（**只证明类型检查**）。
- [ ] macOS 零变化：跑 macOS 相关用例。

## 真机验收

- [ ] **待用户在 Windows 11 真机验证**：Mica 亮 / 暗 / 窄窗截图；主题切换后 Mica 明暗跟随；「降低侧栏透明度」可用；拖动 / 缩放无卡顿、无露底；窗口阴影与边框正常。
- [ ] **待用户在 Windows 10 真机验证**：窗口实色、与改动前一致；开关禁用并显示原因。
- [ ] 待验证：系统「透明效果」关闭时 Mica 退实色，WebView2 是否映射 `prefers-reduced-transparency`。

## 已知口子

- `apply_mica` 不回报 DWM 的 HRESULT，「安装成功」只等于「系统版本支持」（见 design）。

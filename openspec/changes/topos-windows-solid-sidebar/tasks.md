# 任务

## UX 初稿

- [x] WS-01 亮 / 暗初稿（真实 tokens.css + 无头 Chrome），标注「按用户 2026-10-30 裁决落图」，写入 design 与 spec；单独提交，早于实现提交。
- [ ] 用户确认初稿（未确认前不得写成「已确认」）。

## 实现（Red → Green → Refactor → Wire）

- [ ] Red：壳判定纯函数的 `cargo test`、Windows 窗口配置的 vitest、外观设置项的浏览器用例。
- [ ] Green：`sidebar_material_for` + 合并 `install_native_material`；Windows 窗口配置不透明；设置项按能力位渲染。
- [ ] 变异检验：Windows 判定改回原生材质；Windows 窗口配置改回透明；设置项改回禁用态。
- [ ] 受影响测试、typecheck、lint、Sumi check。

## 真机验收

- [ ] **待 Windows 11 与 Windows 10 真机**：亮、暗、窄窗各一张原生窗口截图（文件名带构建短 SHA）；启动瞬间不透出桌面；拖动、缩放窗口时侧栏不透；设置「外观」不出现「降低侧栏透明度」。
- [ ] macOS 真机回归：侧栏仍透明，「降低侧栏透明度」仍可用。

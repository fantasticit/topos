# 任务

## 设计阶段

- [x] 读取仓库规则、现有实现与既有裁决，逐项定位根因。
- [x] 保存 UX-01 v0.1 的可编辑 SVG 与亮、暗 PNG，并在 design/spec 内嵌。
- [x] 明确收起状态的作用域、24 小时上限、进程退出及容量淘汰行为。
- [x] 判断并行最新动态的价值和平台边界；本轮不改实现。
- [x] 指挥已单独提交本轮 design/spec/PNG，进入实现阶段。

## 实现阶段

- [x] 先写几何覆盖与重挂收起的行为用例；目标模块尚不存在时两份测试各红一组。随后补插件 control、界面重挂与浏览器几何用例。
- [x] 实现按实际周长运行的四边亮头与插件侧收起状态保持，control 已在 manifest 和激活入口登记，界面已接入。
- [x] 跑受影响包的单元用例、类型、lint、构建与 Sumi 检查；变异记录见下。
- [ ] 对照 UX-01 核查亮、暗主题、窄窗、900×4153 长卡、键盘焦点与两档减少动态效果。
- [ ] 留存带构建 SHA 的桌面原生窗口亮、暗、窄窗证据；浏览器用例若因沙箱无法启动，明确记为未运行。

## 裁决与待验

- 指挥裁决：本轮不做并行成员自动跟随，因为会抢走用户的阅读位置；组内成员定位由任务 E 解决。参见 design D3。
- SVG 路径动画在目标 WKWebView / WebView2 的实机表现需实施阶段验证；图只表达设计意图，不算运行证据。

## 本轮验证与变异记录

- `pnpm --filter '@topos/plugin-team^...' build`：退出码 0。
- `pnpm --filter @topos/plugin-team test`：113 个文件、1112 条单元用例通过。首次包级运行有 2 条旧用例失败：插件登记清单新增两个 control 方法，以及黑板调用不再是第一条 control 调用；更新对应断言后复跑通过。
- `pnpm --filter @topos/plugin-team typecheck`、`pnpm --filter @topos/plugin-team lint`、`pnpm --filter @topos/plugin-team build`、`node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：退出码均为 0。构建有 antd 的 `use client` 指令忽略警告。
- 变异一：把 `beam-geometry.ts` 的亮头上限 `72` 改成 `144`，`beam-geometry.test.ts` 红 1/2 条；还原后原文与还原文件 SHA-256 均为 `83ca35a98700d0ab75243c03d742d7bbcc547c80c4833c74acbed5b4e9237829`。
- 变异二：把 `member-collapse.ts` 的键从工作区／会话／卡改成工作区／卡，`member-collapse.test.ts` 红 1/3 条；格式化后再次变异与还原，原文与还原文件 SHA-256 均为 `a306acc82e3865aabc918091ba3a136174fb6a3f5d13fbf73630aff172ad8b3b`。两处均另以逐字节比较确认一致。
- 浏览器用例已写入 `member-card-height.browser.test.ts`，本沙箱按指挥要求未运行；因此四边实际绘制、900×4153、亮暗、窄窗、键盘与两档减少动态效果及桌面真机证据仍待指挥验证。

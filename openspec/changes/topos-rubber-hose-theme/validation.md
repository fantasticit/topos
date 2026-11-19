# 验证记录

用户随后提供的四处真实反例及本轮修复，以 [layout-validation.md](layout-validation.md) 和 [layout-review.md](layout-review.md) 为准。下文保留先前轮次的历史证据，不能替代本轮验收。

日期：2026-11-18。当前实现：`603c49480`；独立工作区分支：`codex/rubber-hose-theme`。

## 已有证据

- `pnpm --filter @topos/app... build` 通过；完整桌面运行时包树及前端构建通过，评审修复后再次构建。最终字号滑杆接线后 `@topos/ui` 和 `@topos/plugin-app-theme` 构建通过，sidecar 已重新暂存最新资源。
- 代码提交钩子的 lint-staged、ESLint、格式化与 `sumi run check` 的 delta 档通过，未绕过钩子。
- `pnpm verify:affected` 在 `603c49480` 干净工作树上通过：19 个计划；BDD 7 个场景、26 步通过。回执 tree：`3939593fbefdb473ea772871ee000ea1d27b95df`，完成时间 `2026-11-18T17:09:13.702Z`。本文件及截图属于之后的文档记录，不改变实现。
- 专项契约回归：宿主风格／动效单独改变会发送新序号，退出时显式恢复默认；旧消息清除扩展状态；客户端现有连接用例。合计 7 条通过。
- 手工变异：把客户端 `controlStyle === 'illustrated'` 判据改坏，专项回归 1 条失败；随后逐字节恢复，回归通过。
- 六份上游脚本去掉 ESM 注册包装后，SHA-256 均与来源记录一致。
- Impeccable 机械 detector 结果为 `[]`。

## 浏览器行为复验

入口：开发服务的 `test/illustrated-controls.html`，实际复用共享适配器及外观引擎；这只是组件验收，不是原生验收。

1. 开关、文本输入、复选框改变真实表单值；字号滑杆用方向键从 14 到 16，角色与真实值一致。
2. 保存按钮一次点击，提交计数为 1；禁用控件保留禁用语义。
3. 受控开关模拟回滚，角色恢复到实际值；减少动态效果时 `RubberHose.calm === true`。
4. 退出主题后角色元素数量为 0，受控表单值保留。
5. 独立评审指出非受控值会重置，追加 `defaultValue`／`defaultChecked` 夹具后复现：输入“保留未保存的内容”、取消勾选、滑杆到 16，切出再切回得到原默认值、勾选恢复、滑杆 14，且输入 DOM 被替换。
6. 稳定包装修复后同一操作得到：`sameNode: true`、输入仍为“保留未保存的内容”、勾选仍为 false、滑杆仍为 16。输入聚焦时改变真实外观根属性并等待插画卸载，`focusPreserved: true`。
7. 暗色复选标签前景为 `rgb(244, 229, 195)`，标签包装背景透明，页面保持深色。480px 下 `scrollWidth === 480`。最终稳定截图中的主按钮为金色、深墨文字；禁用状态沿用组件库语义。

![暗色浏览器组件验证，非原生截图](assets/browser-controls-dark-603c49480.png)

![480px 浏览器组件验证，非原生截图](assets/browser-controls-narrow-603c49480.png)

## 原生复验与独立评审

用户解锁后，在实际 macOS Tauri WebView 补拍了 `assets/native-*-603c49480.png`，覆盖浅色、深色、756 逻辑像素半屏及实际设置控件。开发服务在上一轮结束后停止，本轮已重启；非受控表单验证在重新加载后的原生 WebView 中进行。

- 真实外观入口可选择、退出再返回本主题；退出后字号恢复原有选择器，返回后恢复插画滑杆，实际字号保持 14／13。
- 界面字号通过方向键从 14 到 15，再恢复 14；焦点轮廓可见，角色数字同步。
- 同一个原生 WebView 加载已提交的组件夹具后，临时备注输入“保留未保存的内容”、取消勾选、方向键将临时字号改为 16；切出再切回主题后，三个实际值均保留。截图 `native-form-state-603c49480.png` 同时显示聚焦输入与深色复选标签。
- 真实模型修改表单的复选标签在深背景上可读；只在本地验收模型中改变临时选择，随后取消，未调用外部模型。
- 完全退出并重新打开验收应用，后台服务重新启动并连接。外观入口显示本主题、深色和“始终减少”仍被保存；字号仍为 14／13。证据 `native-cold-start-603c49480.png`。
- 独立界面评审对两个 P1 均给出 `resolved`，最终 `disposition: ship`；该结论只覆盖两项修复的评分，完整原文见 [review.md](review.md)。

![原生深色控件](assets/native-dark-controls-603c49480.png)

![原生状态往返与标签](assets/native-form-state-603c49480.png)

## 剩余门禁

- `sumi run check --tier runtime` 已通过受影响测试回执检查，但仍为 `PENDING`，等待 general 与 interface 两组准则评审。派发要求全新代理的初始线程目录就是本任务 worktree；当前多代理工具没有 cwd 参数，根会话仍绑定主 checkout，应用工具也拒绝挂载此非托管 worktree。没有以事后 `cd` 冒充满足要求，也没有提交不合规评审或更改守卫。
- Windows 未实测；没有真实外部模型调用或安装包交付。

## 追加截图续查

技能按钮首帧尺寸与紧凑开关配色的最新修复、原生截图及检查见 [button-validation.md](button-validation.md)。

## 四处截图再核对

最新快捷键修复和其余三处入口的当前状态见 [shortcut-validation.md](shortcut-validation.md)。

## 全部插件覆盖续查

隐藏恢复、嵌入根色板与日历主题来源的最新修复见 [plugin-validation.md](plugin-validation.md)。

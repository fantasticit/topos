# 用户截图驱动的布局修复

本轮修复高度、额外背景与虚线；继续原主题任务，用户要求覆盖此前暗色暖纸底板和虚线焦点方案。

## 反例与根因

- `assets/layout-reported-1.png`：上下文开关异常留高并遮住标签。真实 macOS 插件页报告 CSP 拒绝动态内联样式，Shadow DOM 的 `.box` 实际定位为 `static`，原画缩放布局失效。普通浏览器夹具没有该策略，之前遗漏了这个边界。
- `layout-reported-2.png`：普通输入顶部预留 54px，暗色角色底板形成额外背景块。
- `layout-reported-3.png`：主题规则同时命中复合输入外壳和内部输入，产生双重边框。
- `layout-reported-4.png`：全局 `:focus-visible` 命中正文编辑器；包装层还会重复表达焦点。

## 修正

1. 从上游原有 Shadow DOM 样式文本构造组件样式表并采用，移除内联样式节点；保留上游原文，不放宽 CSP。隐藏重复交互层的规则进入同一样式表。
2. 绘制层固定比例和宿主高度，移除角色暖纸背景。钢笔采用同行 48×34px 图，不再预留顶部空间。
3. 复合输入内部取消边框，外壳承担边界。
4. 控件键盘焦点使用主题细实线；正文编辑器沿用既有容器反馈，取消附加外框。
5. 滑杆、进度画布数字读取页面墨色，透明底时在暗色页面仍可读。

## 已有证据

- UI 包及两个直接入口插件构建通过；应用 typecheck、ESLint、Prettier 与 diff 空白检查通过。
- 原生插件中仅采用构造样式表，`.box` 从 `static` 恢复 `absolute`，未放宽 CSP。
- 浏览器追加严格 `style-src 'self'` 后重新挂载：采样角色各持有一份 adopted stylesheet，定位为 `absolute`，背景透明；普通输入行高 34px。
- 人工撤去 adopted stylesheet 后定位退回 `static`，恢复保存的数组副本后重新为 `absolute`。这是浏览器人工失效模式核对，不冒充单元测试的实现变异。
- 搜索框可实际录入，内部边框 0px、外壳 1.5px；键盘进入任务编辑区时 outline 为 none。
- 非受控备注切出再返回主题后保留。

## 最终验收状态

完整桌面前端与全部随仓插件通过 `prepare-bundle.mjs` 构建和铺包。之后 P2 修正只取消输入包装外框，UI 与外观插件重新构建、暂存并在实际窗口复验。

最终实现提交：`207e9ebde`。`pnpm verify:affected` 退出 0，19 个计划全部通过，BDD 7 场景、26 步通过；回执 tree 为 `c45eb5b6f8e26321e64d1210ef9970b631173486`。Sumi delta 检查及提交钩子通过，没有绕过钩子。

实际 macOS Tauri 截图：

- [上下文开关](assets/layout-fixed-context.png)：角色和标签不重叠，没有纸面底板。
- [暗色字体输入](assets/layout-fixed-font-dark.png)、[浅色字体输入](assets/layout-fixed-font-light.png)、[半屏字体输入](assets/layout-fixed-font-narrow.png)：普通输入保持单行，钢笔同行，最终取消包装外框，只保留输入自身的焦点反馈。
- [快捷键搜索](assets/layout-fixed-shortcuts.png)、[半屏搜索](assets/layout-fixed-shortcuts-narrow.png)：仅外壳描边。
- [任务正文](assets/layout-fixed-composer.png)：正文没有虚线内框。
- [480px 浏览器夹具](assets/layout-fixed-narrow-browser.png)：content 与 viewport 均为 480px；这是组件验证，不冒充原生截图。

独立评审本轮以用户四张图为主证据，重新完整评审。四处问题均为 match；新增 P2“输入重复焦点”在 `207e9ebde` 修正，三张原生复验均 resolved，最终 `disposition: ship`。完整评审与评分见 [layout-review.md](layout-review.md)。旧评审不能覆盖本轮反例。

Sumi runtime 两组评审的初始线程目录限制仍独立存在，不将本轮复验写成该门禁通过；Windows 未实测。

## 追加截图续查

技能按钮首帧尺寸与紧凑开关配色的最新修复、原生截图及检查见 [button-validation.md](button-validation.md)。

## 四处截图再核对

最新快捷键修复和其余三处入口的当前状态见 [shortcut-validation.md](shortcut-validation.md)。

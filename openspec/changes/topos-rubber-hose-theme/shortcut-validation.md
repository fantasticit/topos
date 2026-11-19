# 四处截图续查与快捷键修复

用户追加四张截图后，从真实原生入口重新检查。事前初稿和设计补充为 `3b1d66363`，生产修复为 `c3bde4319`。

## 逐项核对

| 用户反例                                                 | 当前证据                                                                                                                                                           | 本轮处理                                                                                |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| [上下文开关错位](assets/shortcut-reported-1.png)         | [深色半屏](assets/shortcut-context-dark-narrow.png)、[浅色半屏](assets/shortcut-context-light-narrow.png)                                                          | 当前未复现：开关与说明同行，阈值在下方，不互相遮挡。保留前轮修正，不据截图猜测来源。    |
| [称呼输入底板和钢笔错位](assets/shortcut-reported-2.png) | [深色半屏](assets/shortcut-general-dark-narrow.png)、[浅色半屏](assets/shortcut-general-light-narrow.png)                                                          | 当前未复现：钢笔同行、无底板、不覆盖保存按钮。                                          |
| [快捷键嵌套胶囊](assets/shortcut-reported-3.png)         | [深色半屏](assets/shortcut-shortcuts-dark-narrow.png)、[浅色半屏](assets/shortcut-shortcuts-light-narrow.png)、[深色宽屏](assets/shortcut-shortcuts-dark-wide.png) | 本轮复现并修复：按钮承担单层边界，取消内部 kbd 底色和内边距，空闲时隐藏等待图标空占位。 |
| [文件搜索双框](assets/shortcut-reported-4.png)           | [深色半屏](assets/shortcut-files-dark-narrow.png)、[浅色半屏](assets/shortcut-files-light-narrow.png)                                                              | 当前未复现：搜索只有外壳边框。                                                          |

以上均为真实 macOS Tauri 截图；半屏宽度为 756 逻辑像素。前三类当前未复现的结论不能反推用户截图来源，也不声称在本轮重复修复了它们。

## 快捷键根因与行为验证

快捷键录入使用 WaitButton，空图标最小宽度为 14px，连同间距将文字推离按钮中心约 11px；kbd 又带独立底色及内边距，与主题按钮形成重复胶囊。修正仅作用于 illustrated 主题和录入按钮：原高度 32px，最小宽 64px，较长组合键自然扩展；等待状态继续显示原反馈，不改录入、保存、清除和禁用逻辑。

浏览器直接挂载真实 ShortcutRecorder，使用本地延迟回调，不连接用户偏好：

- 点击进入录入，Escape 取消，保存调用为 0。
- 键盘聚焦后 Space 进入录入，提交组合键仅调用保存一次；等待期间 aria-busy=true 且图标显示，结束后图标隐藏。
- 正常主题规则下，文字中心偏差约 0.004px。人工禁用该模块样式后偏移 11px，恢复后回到约 0.004px。这是人工失效模式实验，不冒充自动化变异检验。
- 切出 illustrated 后恢复原 kbd 底色与原图标样式，主题作用域成立。

原生页面核对了录入状态可进入，随后退出设置；重新进入后原绑定仍在。未改用户绑定、业务开关或称呼，验收后恢复深色及原常规窗口尺寸，减少动态效果偏好保持原值。

## 检查和边界

应用 build（含 TypeScript 与 Vite）退出 0；修改 CSS 的 ESLint、Prettier 和 git diff --check 通过。Sumi delta `r20261119020856495-d07024` 为 PASS。没有新增表现层断言测试，本次是局部样式修正，以真实入口和可重复人工步骤核对。

独立界面评审逐一查看四张原图、九张当前原生截图及事前原型，完整五节结论为 ship，无实质 findings；行为验证来源与只读评审边界分别记录，见 [shortcut-review.md](shortcut-review.md)。

Sumi runtime 两组准则评审的初始线程目录限制仍未解除；本轮 delta 与界面评审不替代该门禁。Windows 未实测。

`pnpm verify:affected` 退出 0，19 个计划全部通过，BDD 7 场景、26 步通过；回执 tree `9aa55e9caea8a89e84a1252e0c028b245c4f3761`，head `c3bde4319337ff3359e889eec893824dd695564f`。后续仅补充文档及截图。

## 全部插件覆盖续查

隐藏恢复、嵌入根色板与日历主题来源的最新修复见 [plugin-validation.md](plugin-validation.md)。

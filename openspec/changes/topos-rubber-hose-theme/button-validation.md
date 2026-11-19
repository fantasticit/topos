# 技能按钮与紧凑开关续查

本轮以用户追加的两张截图为反例，继续同一主题任务。设计补充与初稿先在 `77e3d111d` 提交，生产修复为 `602f6c5d6`。

## 根因与修正

- [技能页原图](assets/button-reported-1.png)：始终减少动态效果时，绘制层尚为隐藏状态就调用 `fit()`，宽度为 0，退回上游原始 300px；随后停止动画及尺寸监听，导致角色溢出按钮。修正为采用组件样式后先标记绘制层可见，再测量、绘制首帧。保持减少动态效果，不依赖动画恢复尺寸。
- [插件页原图](assets/button-reported-2.png)：紧凑开关使用既有黑白配色。主题限定规则补齐底色、选中态、边框与手柄的 token；保留 small 尺寸、点击目标、禁用状态和原业务启停逻辑。

## 有区分力的复验

浏览器在减少动态效果下首次挂载，两个按钮均为宿主 68px、绘制 68px，缩放约 0.226667；保存点击一次仅计数一次。手工重现隐藏时测量得到 300px，显示后重新测量恢复 68px。这是人工失效模式实验，不冒充自动化变异测试。退出再进入主题后仍为 68px。

紧凑开关保持 28×16px，选中态采用主题金色，取消选中与禁用语义成立。浏览器夹具用于交互与尺寸核对，不冒充原生页面。

完整铺包后真正重启临时 Tauri 窗口，在始终减少动态效果下首次进入技能页，未手动重算尺寸；角色进入按钮且不遮挡技能卡片。安装按钮能打开既有安装对话框，随后关闭，没有安装任何内容。插件页仅核对显示，没有更改业务开关。

实际 macOS 截图：

- 技能页：[深色](assets/button-fixed-skills-dark.png)、[浅色](assets/button-fixed-skills-light.png)、[半屏浅色](assets/button-fixed-skills-narrow.png)。搜索为单层边框，按钮无纸面底板，角色不溢出。
- 插件页：[深色](assets/button-fixed-plugins-dark.png)、[浅色](assets/button-fixed-plugins-light.png)、[半屏浅色](assets/button-fixed-plugins-narrow.png)。紧凑开关与页面主题一致。

验收后恢复原来的深色偏好，减少动态效果仍为始终减少。

## 检查与限制

UI 构建、完整 `prepare-bundle.mjs` 构建铺包、相关 ESLint 与 Prettier 均退出 0。Sumi delta `r20261119014904242-422e76` 为 PASS。`pnpm verify:affected` 退出 0，19 个计划通过，BDD 7 场景、26 步通过；回执 tree `aa13c7d09e25a14da816079dd4ae7ceff5cb261e`，head `602f6c5d639afc112b96a964047219c1c2320502`。

独立界面评审另见 [button-review.md](button-review.md)。Sumi runtime 两组准则评审仍受初始线程目录要求限制，不能把界面评审替代该门禁；Windows 未实测。

## 四处截图再核对

最新快捷键修复和其余三处入口的当前状态见 [shortcut-validation.md](shortcut-validation.md)。

## 全部插件覆盖续查

隐藏恢复、嵌入根色板与日历主题来源的最新修复见 [plugin-validation.md](plugin-validation.md)。

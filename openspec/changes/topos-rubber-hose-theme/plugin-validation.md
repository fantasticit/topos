# 全部插件主题覆盖与隐藏恢复修复

用户明确「全部都用」。本轮覆盖全部有界面包的共享控件与主题接线，不为无界面的后端插件虚构页面，不改业务流程。

## 已复现的三个来源

1. [用户截图](assets/plugin-reported.png)与[真实原生反例](assets/plugin-native-hidden-red.png)：技能页保留隐藏期间切换主题，再回到技能页，按钮占位 68px，角色却按 300px 绘制。前轮修正只覆盖可见页面首帧，遗漏祖先隐藏。静态按钮同步分支现在也先 `fit()` 再绘制，由既有 ResizeObserver 处理恢复与尺寸变化。
2. [插件正文反例](assets/plugin-native-theme-red.png)：主按钮已主题化，正文与卡片仍是默认灰色。原生检查显示宿主 foreground 为 `42 69% 86%`，多个嵌入根却为 `240 6% 96%`；命中系统暗色媒体条件下的 `[data-plugin-surface-root]:not([data-scheme])`。构建层把独立页面的备用配色变成了插件根自己的色板。现在过滤带条件的纯文档根，混合选择器逐项过滤，组件规则和失败态选择器保留；独立页面不受此构建变换影响。
3. 独立评审发现日历另建默认主题覆盖共享上下文，且不订阅控件风格。日历现复用公开 SurfaceConfigProvider，保留初始明暗、字号、中文 locale、原操作与页面状态。

三个修正分别有事前设计记录。隐藏恢复初稿提交 `48fbb365d`，主题继承初稿 `ff7be93ca`；日历沿用同一主题初稿的评审修复记录先于实现提交。最终生产实现为 `ec44b0121`，包含 `18ec587c2`、`310d7995d` 两个共享修正。

## 全部入口审计

检查 16 个有界面包、163 个 surface TSX 文件。六类已支持插画的标准控件没有剩余直接具名 Ant 导入绕过；补齐了一处按钮的公开共享入口。标准主按钮、开关、滑杆、复选、普通输入和进度走适配器；图标、小尺寸、复合输入等沿用同主题的紧凑形态与命中目标。选择器、页签、浮层等由共享实时主题与宿主变量提供外观。

日历是插件与连接器源码中唯一另建实时 Ant 主题的包装，现已移除该独立计算；bootstrap 主题获取仍兼容原调用。入口审计证明接线范围，不等于每个插件所有业务状态都经过人工验收。包清单见 [plugin-coverage.md](plugin-coverage.md)。

## 真实入口复验

完整重建后真正退出临时 Tauri 进程，重新铺入 sidecar 与 catalog，再启动；清除的是旧模块进程与临时原型，没有靠运行时补丁取得最终截图。日历 P1 修复后单独完成日历包构建、重新生成 catalog 并再次退出／启动。最终只读复验没有发送模型任务、连接消息通道、安装技能或保存日历事项。

- 隐藏恢复：技能 → 插件 → 设置外观 → 清晰 → 橡皮管动画 → 关闭设置 → 技能。亮暗两档均正常，角色不越出按钮：[暗色](assets/plugin-skills-retained-dark.png)、[浅色](assets/plugin-skills-retained-light.png)、[756px 半屏](assets/plugin-skills-retained-narrow.png)。浏览器夹具按同一隐藏／主题切换／显示路径，两个按钮均从宿主 68px、绘制 300px 恢复到宿主与绘制均为 68px。
- 消息通道正文、卡片、边框与角色按钮统一：[暗色](assets/plugin-channels-dark.png)、[浅色](assets/plugin-channels-light.png)、[半屏](assets/plugin-channels-narrow.png)。先打开知识库，再进入其他插件，未再被其备用色板覆盖。
- 知识库：[暗色](assets/plugin-wiki-dark.png)、[浅色](assets/plugin-wiki-light.png)；智能体：[暗色](assets/plugin-agents-dark.png)、[浅色](assets/plugin-agents-light.png)。知识库浅色图包含本地测试工作区读取错误，只核对错误状态的主题，不宣称知识库业务通过。
- 日历主按钮、筛选控件和页签：[暗色](assets/plugin-calendar-dark.png)、[浅色](assets/plugin-calendar-light.png)；事项编辑浮层：[暗色](assets/plugin-calendar-editor-dark.png)、[浅色](assets/plugin-calendar-editor-light.png)。真实主题往返与明暗切换后，当日页签和 11 月 19 日选择保持，随后恢复今天及月历。浮层取消退出，没有保存事项。筛选可访问性树曾显示展开选项，截图停留于收起态，因此不把它作为展开菜单的独立视觉证明。
- 其他已核对暗色入口：[定时任务](assets/plugin-automation-dark.png)、[GitHub](assets/plugin-connector-dark.png)、[我的文件](assets/plugin-files-dark.png)、[插件列表](assets/plugin-plugins-dark.png)、[MCP](assets/plugin-mcp-dark.png)、[文档渲染](assets/plugin-documents-dark.png)、[网页访问](assets/plugin-web-dark.png)、[运行时](assets/plugin-runtime-dark.png)、[记忆](assets/plugin-memory-dark.png)。

验收后恢复深色与始终减少动态效果；插件列表补拍将窗口置于屏幕内，避免无效捕获。

## 自动检查与变异

- UI 行为回归先红：恢复后预期 68，实际 300；修正后绿。UI 包 4 个测试文件、11 个用例通过。
- 构建边界回归先红：带主题条件的文档根被改写进插件；修正后 4 个构建用例通过，保留普通组件与失败态规则。
- 三个实现变异各杀死 1 个用例：移除静态按钮测量、移除根选择器的 not 条件识别、绕过混合选择器过滤。每次均逐字节恢复并核对 SHA-256，再运行绿态验证。
- 完整 prepare-bundle 构建铺包退出 0；最后日历局部修正之后，日历包构建、catalog 生成与相关 ESLint、Prettier、diff 检查退出 0。Sumi delta `r20261119024702151-b1afd5` 为 PASS。
- 最终实现 `ec44b0121` 的 `pnpm verify:affected` 退出 0，21 个计划全部通过，含新增 UI／构建边界回归及 BDD 7 场景、26 步。回执 tree `f540b3f976f53b9ce0ddcbee40438ddde60f8880`，head `ec44b01212c87658835b876d362c306f102bae6f`。

## 评审与未完成项

独立评审先要求补拍一张无效插件列表图，补拍后有效；完整评审追加的日历 P1 已修复并复核 resolved，最终 ship 仅覆盖本轮主题与尺寸修复。完整记录见 [plugin-review.md](plugin-review.md)。

Sumi runtime 两组准则评审仍受初始线程目录要求限制，本轮检查和界面评分不替代该门禁；没有将旧 runtime 结果外推为当前提交通过。Windows 与外部供应商任务未实测。

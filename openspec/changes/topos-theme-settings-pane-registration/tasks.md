# 应用主题设置入口归位任务

- [x] 根因调查：确认应用主题 surface 缺少 `pane` 放置元数据，平台因而按插件页缺省入口展示。
- [x] UX 初稿、入口裁决、状态与验收映射归档。
- [x] Red：新增应用主题清单与运行时注册一致性用例，并证明旧声明失败。
- [x] Green：由应用主题插件声明设置面板放置、分组与说明。
- [x] Wire：真实插件目录经 Host `plugin.list` 与 App 通用设置聚合链路显示唯一「外观」，并可打开 surface 会话；插件页排除规则由通用 placement 用例守住。
- [x] 变异检验：破坏放置字段后 2 条相关用例变红，再逐字节恢复。
- [x] 验证：目标单测、清单契约解析、完整类型检查、变更文件 lint / 格式检查与 Impeccable detector 通过。

## 缺陷记录：插件设置面板滚到底没有底部留白

- 现象（桌面端实测）：「设置」里「记忆」「外观」滚到底，最后一张卡片贴着面板底边，圆角下沿被裁。原稿（`assets/ux-theme-settings-pane-v1.png`）没有画底部留白，补示意 `assets/settings-pane-bottom-padding.svg`：期望卡片底边与面板底边相隔一个 `--space-panel`。
- 根因（平台层，非插件）：设置右栏 `.content` 是竖向 flex + 滚动区，下内边距 `--space-panel`；其唯一子项 `.surface`（`plugin-settings-pane.module.css`）有 `min-height: 100%` 却保留了 `flex-shrink: 1`，内容一长即被压回恰好一屏高，正文溢出它的盒子，下内边距落在被压短的盒子之后，滚到底时被溢出内容吃掉。所有 `settingsPlacement: pane` 的插件面板共用这一个容器，故同受影响。
- 修法：`.surface` 加 `flex: none`，按内容长高；不碰任何插件。
- [x] Red：`test/integration/settings-pane-padding.browser.test.ts` 在亮 / 暗、1000px / 420px 下量「最后一张卡片底边到滚动区底边」应等于下内边距，修前 4 条红（实测缺口 26 与 36px）。
- [x] Green：上述一行样式；同一组用例转绿，含无横向溢出与短内容不出现纵向滚动。
- [x] 变异检验：去掉 `flex: none` 即 4 条变红，恢复后全绿。

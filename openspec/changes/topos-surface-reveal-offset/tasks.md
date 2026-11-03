# 任务

## 本轮：仅设计

- [x] 只读追踪活动面板、`conversation.reveal`、`LiveInstanceGroup`、界面端口与实例卡 DOM，记录根因和现有退路。
- [x] 比较主动上报与按需请求两案，推荐主动上报；在 `design.md` 约定通用字段、次版本兼容、失效清理和虚拟化边界。
- [x] 只写 proposal / design / tasks；不生成 UX 图片，不写实现、用例或变异结果，也不提交。

## 第二阶段：实施前设计材料（2026-11-02）

- [x] 核对已提交设计缺少 UX 图片与 spec；补充局部前后图 `UX-01 v1`、可编辑绘图源、交互与状态规格。
- [x] 指挥已将初稿、spec 及文档变更独立提交（`d59a04804`）；本阶段不执行 `git commit`。
- [x] 上述独立提交后继续实现。

## 第三阶段：实施（2026-11-02）

- [x] 核对 UX-01 初稿与 spec 的独立提交先于界面实现；实现只改变滚动落点，未改布局、文案或样式。
- [x] Red：契约新用例在旧实现上 8 条中红 1 条（有效位置快照被拒）；其余无效输入本来即被未知字段拒收。补了组快照、导航计算、实例键与兼容用例，以及浏览器用例。
- [x] Green：可选 `revealOffsets` 解析、数量和键长上限、重复键与几何范围校验；界面握手次版本 1.5 与旧 App 能力判断；实例界面按布局变化合并上报完整快照。
- [x] Wire：活动面板与 `conversation.reveal` 均走 `navigateToDockTarget`，在组内有有效位置时按当前矩形滚动；旧界面、无效报告和卸载组沿原降级链处理。
- [x] 定向验证与变异检验；结果见下。

### 验证记录

- 依赖构建：`pnpm --filter '@topos/app^...' build`、`pnpm --filter '@topos/plugin-team^...' build`，均通过。
- 定向类型检查：`@topos/plugin-contract`、`@topos/plugin-ui-api`、`@topos/app`、`@topos/plugin-team` 均通过。
- 定向用例：契约位置 8 条、界面客户端 9 条（含实例推送 4 条与握手 5 条）、App 组内定位 3 条、原有对齐 4 条、实时组 6 条、成员位置 1 条、外层键 1 条，均通过。实例推送用例原先用单次 `setTimeout(0)` 等消息，组合运行时曾提前断言；改按实际消息投递条件等待后复跑通过。
- 插件边界门禁：`pnpm --filter @topos/plugin-acceptance exec vitest run test/package`，47 份文件、238 条通过。
- Sumi：`node ./node_modules/@fantasticit/sumi/dist/bin.js run check`，delta 检查通过。Impeccable detector 对改动界面文件返回空问题列表。
- 静态文件检查：`pnpm verify`，23 个改动源码与测试文件的 ESLint、占位内容校验通过；Prettier 对改动代码文件检查通过。
- 变异：临时把组内定位的居中偏移改成 `0`，`reveal-offset-navigation.test.ts` 2 条中红 1 条；随后逐字节还原并核对 SHA-256，复跑 2 条通过。
- 浏览器用例首次由指挥运行时，两条均在断言前报 `__vite_ssr_dynamic_import__ is not defined`：`page.evaluate` 回调中的动态 `import()` 被 Vitest 转成只在 Node 侧存在的辅助函数。已改为 `reveal-offset.html` 加载 `.ts` 页面夹具，由页面静态导入被测模块；用例只调用 `window.revealOffsetFixture`，分别检查三张不同高度卡片中的第二张、最后一张居中，以及前卡增高后两次落点随之移动。本次沙箱未运行 Playwright，浏览器结果仍待指挥复跑；桌面端真机结果也待指挥验证。此处不把 UX 初稿当作实际截图。

## 真机验收

macOS 原生窗口，构建 `14704b35c`（已合入 `topos-team-activity-scroll` 的修复，否则右栏成员卡被截断、点不到），隔离目录里经真实团队流程产生的示例会话，不含用户数据。展开执行过程后点第二位成员，对话区落到该成员抬头。

![亮色，窗口 1280](assets/live-light-reveal-offset-1280-14704b35c.png)

![亮色，窄窗 820](assets/live-light-reveal-offset-narrow-820-14704b35c.png)

![暗色，窗口 1280](assets/live-dark-reveal-offset-1280-14704b35c.png)

![暗色，窄窗 820](assets/live-dark-reveal-offset-narrow-820-14704b35c.png)

证据缺口：这组画面走的是成员行锚点，用于确认定位路径没有回归。实时卡组内第二张的精确偏移只有浏览器用例，示例会话里没有多实例实时卡组；Windows 未验证。

诊断记录：执行过程未展开时成员行未挂载，面板提示未在对话记录中出现，这是既有降级，不是本分支回归。

# 任务与验收

- [x] 用户确认初始边界；在 Beam a80d5b344 后独立开发。
- [x] V1 初稿先行提交 f5ba8e598；用户随后用截图将目标修订为底部发送 / 停止按钮。
- [x] 创建 B1–B4 v2 初稿、可编辑源及覆盖规格；v1 明确标记为被替代。
- [x] 撤回未提交的段头接线；共享按钮 busy 时使用 20px working Orb。
- [x] 验证停止 / 发送、禁用、主题、暂停与恢复，运行受影响检查。
- [x] 归档原生亮暗、窄窗及停止后截图；源码提交 ce3873332。

## 浏览器行为证据

实际渲染本 worktree 的共享 `ComposerSendButton`，不维护文案 / 颜色 / 像素断言用例。

- busy 时按钮为停止且 aria-busy=true，Canvas 为 20px；点击仅 stop=1、send=0。切回空闲 Canvas 数量为 0，点击后 stop=1、send=1；禁用状态下 DOM click 不再增加任何回调。
- Canvas 连续采样：正常 14 个不同帧，应用减少动态效果后 1 帧，恢复后 13 帧；系统减少动态效果稳定后 1 帧，离屏稳定后 1 帧；回到可见页面和视口后恢复为 14 帧。采样间隔仅作为轮询 tick，不以固定等待时间判定状态。
- 手工变异：将 paused 强制设为 true，动画播放断言失败（只有 1 个帧）；逐字节还原后相同探针通过（14 帧），恢复后代码无 diff。
- 应用与共享 UI 类型检查通过；两份改动 TSX 的 ESLint、CSS 的 Prettier 检查通过。UI 构建与应用生产构建通过（Vite 58.64s）；原有大 chunk 提示未修改阈值。Sumi delta 检查及 commit 钩子通过。

## 原生验收（实现截图）

2026-11-18，源码提交 `ce3873332`。实际 Tauri WKWebView，前端来自 Orb worktree 的 Vite 5190；后端源码未改，未改动依赖复用 Beam 基线构建产物，依赖闭包在本 worktree 重新铺设。使用独立测试数据和 127.0.0.1:5202 可控 SSE 模型服务，不调用外部供应商。

- [暗色运行按钮](assets/live-dark-ce3873332.png)
- [亮色及窄窗运行按钮](assets/live-light-narrow-ce3873332.png)：原生 Window → Move & Resize → Left，约 756pt 宽。
- [停止后恢复发送箭头](assets/live-stopped-ce3873332.png)

![原生亮色窄窗按钮 Orb](assets/live-light-narrow-ce3873332.png)

从输入区发送“Orb 按钮验收（仅本机模拟流）”，实际宿主进入运行，空草稿的底部按钮出现 Orb。切换深浅主题后粒子与按钮表面保持对比，段头仍为原状态标记。点击该按钮后运行停止、思考标记撤下、按钮名称恢复发送并显示箭头。未测试外部供应商出字、真实附件上传、自定义皮肤和 Windows WebView2；本次不改变这些处理逻辑。

## v3 阶段联动续作

- [x] 用户确认自动阶段联动；读取当前运行台账和转录投影的不变量。
- [x] 实现前补充 S1–S6 三帧与静止版初稿、设计和规格。
- [x] 按本会话、本次运行派生阶段，并接通普通与待答按钮。
- [x] 验证交错帧、旧轮次、外部发言、无运行标识、排队与待确认，以及原有发送 / 停止行为。
- [x] 原生亮暗与窄窗回归、变异、类型检查和 Sumi delta 检查；归档以下证据。
- [ ] 实现与依赖审计补录提交后，运行受影响测试回执及 Sumi runtime 检查。

## v3 浏览器与隔离证据（2026-11-18）

实现前设计提交 `26222b90c`，阶段实现提交 `a3f40a5ee`。按非核心界面规则使用可复现人工探针，不新增只检查渲染细节的单元用例。

- 使用本工作树 Vite 加载 `composerActivityOf`，19 项阶段与隔离检查全部通过：启动、思考、正文、交错思考、工具优先、工具结束、历史隔离、历史不覆盖正文、外部发言者、缺运行标识、其他会话、台账已结束、已冻结、空增量、用户内容、排队、待确认、完成与失败。行使用明确的 runId、seq、frozen 和 speaker；交错场景使数组顺序与最新 seq 不一致。
- 变异检验：临时移除 `row.runId === run.runId`，使用带时间查询参数的模块导入重新加载实际源码，历史隔离与历史不覆盖正文两项失败（17/19）；逐字节恢复后 19/19。未修改门禁或放宽断言。
- 浏览器夹具实际挂载 `AppComposerDock`，贯穿 `ComposerDock`、`AppComposer` 普通及待答分支、共享按钮和 Canvas。由相同会话/运行的转录行驱动，排队、思考、输出、工具阶段分别呈现 breathing、solving、composing、working，各采样得到 14 个不同帧；待确认分支呈现 breathing 且只有 1 帧。按钮仍只触发停止（stop=1、send=0）。终态恢复箭头、Canvas 数量为 0；运行中填入草稿仍为发送且无 Orb。此项是输入区链路夹具，不冒充宿主端到端验收。
- 对思考阶段开启应用减少动态效果，稳定后采样为 1 帧；恢复系统设置后为 8 个不同帧。20px 尺寸保持不变。此前系统减少动态效果、页面隐藏和离屏机制未修改。
- UI 与 app 类型检查、改动 TS/TSX 的 ESLint、UI 构建通过；应用生产构建通过（最终重跑 1m 2s），保留原有大 chunk 和 SDK eval 提示。Sumi delta `r20261119015001872-0de631` 与实现提交钩子通过。
- 受影响测试首次运行：47 项通过、1 项失败。根因是此前 Beam 已加入 `package.json`，依赖审计点名清单漏记；本次只补上该明确依赖和用途说明，精确比对断言保留。独立依赖审计重跑 5/5 通过。jsdom 对 Orb Canvas 的未实现提示不影响排队链路 6 项测试通过，实际绘制由浏览器和原生验收负责。

人工复验路径：运行开发服务，依次提供当前 runId 的未冻结 think、text、tool 行；令会话 phase 变为 queued、needs-input、idle，观察按钮。给历史 runId 更高 seq 的 think 行、给外部 speaker 一行或不给运行台账，按钮应保持对应当前阶段或回退 working。运行中输入草稿应恢复发送；清空草稿应恢复停止。待确认时 Orb 静止，确认后的实际阶段恢复动画。

## v3 原生验收

源码 `a3f40a5ee`。独立临时应用“Topos Orb State QA”，编译时仅覆盖应用标识、窗口标题和 Vite 5190 地址；使用独立 `TOPOS_HOME=/tmp/topos-orb-state-native-home`，与用户当前的 Orb 开发版数据隔离。macOS SDK 使用本机可用的 26.5。宿主运行真实组合根，模型传输替换为 127.0.0.1:5203 的可控 SSE；未调用外部供应商。

在新建验收工作区的输入区实际发送“Orb 阶段联动验收（仅本机模拟流）”，依次注入 reasoning_content、content 和未完成的 tool_calls 参数片段。界面显示实际思考、正文与工具准备内容，底部按钮分别呈现 solving、composing 和 working；工具未执行。通过设置切换深色，再用原生 Window → Move & Resize → Left 验证约 756pt 窄窗。点击停止后原生按钮恢复发送箭头。

- [亮色思考阶段](assets/live-solving-light-a3f40a5ee.png)
- [亮色正文输出](assets/live-composing-light-a3f40a5ee.png)
- [暗色窄窗正文输出](assets/live-composing-dark-narrow-a3f40a5ee.png)
- [暗色窄窗工具准备](assets/live-working-dark-narrow-a3f40a5ee.png)
- [实际停止后恢复发送](assets/live-stopped-dark-narrow-a3f40a5ee.png)

![原生正文阶段 Orb](assets/live-composing-dark-narrow-a3f40a5ee.png)

待确认与排队在浏览器输入区链路验证，未在此次原生会话中触发；未测试外部供应商、真实工具执行、Windows WebView2 和自定义皮肤。本次未改变它们的处理逻辑。主题切换过渡中曾捕获一张空白截图，未纳入证据。

# 任务

- [x] 根因实验：真实组件 disabled 样式造成文字透明度降低。
- [x] S1 v1 设计源和 design/spec 就绪，初稿未声明用户确认。
- [x] 初稿亮暗图片核对并单独提交 a8d743443。
- [x] 行为测试 Red → Green，变异检验与接线核对。
- [x] lint、typecheck、构建、受影响测试和 Sumi delta 检查。
- [x] 原生 Windows 亮、暗、窄窗验收，记录构建 SHA。
- [ ] 独立评审、PR 和带附件报告。
- [ ] 合入后用户在另一台电脑验证真实 Outlook 同步（已约定延后）。

## 验证记录

- 初始只读语义用例 2 条失败；静态标题实现后通过。将标题改回禁用 button 的变异使 2 条失败、1 条通过，随后逐字节恢复，比对一致。
- 日历包 27 个文件、78 条测试通过；独立评审发现父标题层级记录反向，纠正后标题专项 3 条通过。
- 类型检查、lint、Prettier 和 git diff --check 通过；日历生产 surface 构建成功。Impeccable 检测两个实现文件结果为空。
- 浏览器真实组件：亮色 rgb(26,26,30)，暗色 rgb(244,244,245)，同步标题 tabIndex=-1。430px 长标题样例 document.scrollWidth=clientWidth=430。此项为组件证据，原生证据另列。
- CalendarPage 原有两个视图直接使用 CalendarItems；替换同步来源标题分支，不新增运行入口或存储行为。测试已登记到受影响选择器。
- 新标题测试与旧删除确认框用例隔离；后者在 jsdom 的退出动画会留下焦点捕获，从而干扰同文件的焦点测试。

## 原生桌面验收

构建提交 `61139ac1a`，Windows Tauri / WebView2，使用真实生产 app dist、真实 sidecar、生产插件目录，独立 TOPOS_HOME。通过 calendarStore.importMeetings 导入三条脱敏会议；另一台电脑真实 Outlook 读取仍由用户合入后验证。

- [亮色](assets/live-light-61139ac1a.png)：会议标题清晰，正文、时间与来源层级保持。
- [深色](assets/live-dark-61139ac1a.png)：短标题与长标题均采用正常前景色。
- [窄窗](assets/live-narrow-61139ac1a.png)：原生窗口截图宽 810px，WebView 内容宽 808px；标题、时间与工具栏可读。
- [窄窗长标题](assets/live-long-title-61139ac1a.png)：长标题与纯文本会议均完整可见。
- WebView2 实际 DOM：三个会议均为 H3，颜色 rgb(244,244,245)，tabIndex=-1，标题无横向溢出，document.scrollWidth=innerWidth=808；最后一次原生标题点击检查被用户按 Escape 中断，未计为通过；只读点击与键盘事件由行为测试覆盖。
- 原生验收初次铺目录遇到 Windows EPERM（目录 rename）；将插件产物铺至较短的独立目录并通过 Tauri 资源映射装入后成功。未改产品打包脚本。验收复用既有 Cargo 缓存，重新编译当前提交源码，保留系统标题栏以辨别原生窗口。
- `pnpm verify:affected` 退出码 0：471 条通过、7 条平台条件跳过；包含相关包类型检查、插件边界、日历行为和工具选择器回归。
- Sumi delta：check#r20261102122314796-f964f9，PASS；正式 runtime 评审与报告待后续记录。

# 任务

- [x] 初稿图片、设计与 spec 归档，独立提交 a468e4777（rebase 前为 19fa3b72a）。
- [x] 读取、导入、显示行为用例先红后绿。
- [x] 完成富文本读取、存储与正文渲染接线。
- [x] 类型、lint、构建、包级测试与变异验证。
- [x] Sumi 最终检查：check#r20261102020542363-c92c24，delta PASS。
- [x] 亮暗与窄窗实际组件对照。
- [x] Windows 原生桌面亮色、暗色、窄窗及合并单元格显示验收。
- [ ] 另一台电脑的真实 Outlook 重新同步及真实入会链接验收：用户于 2026-11-02 明确要求留到合入后自行测试，不作为本次推送前置条件。

## 验证记录

- 日历包 26 个测试文件、75 条用例通过；typecheck、lint、build 通过。
- 插件双向边界 20 条通过；受影响测试选择器 158 条通过、7 条平台条件跳过。
- 变异：将导入字段 notesHtml 改为 undefined，4 条正文链路用例失败，随后逐字节恢复，完整包回归通过。
- 真正执行 PowerShell 脚本验证中文 GBK 解码、RTF 传输、纯文本降级和输出预算；COM 对象由夹具替换。
- 独立审查指出总输出预算与修饰键打开链接问题，已修复并增加行为覆盖。
- 独立复核无新增阻断项，三个相关测试文件共 10 条通过。
- Impeccable 对新增正文组件、链接组件与样式的检测返回空问题列表。
- 使用生产 stageWorkspaceBundledPluginCatalog 单独铺设日历插件，随后直接导入铺包内 dist/plugin.js 成功；iconv-lite、rtf-stream-parser 通过运行时依赖声明随包解析。
- [亮色实现](assets/implementation-light.png)、[暗色实现](assets/implementation-dark.png)、[430px 窄窗实现](assets/implementation-narrow.png)：浏览器加载生产 CalendarItems 组件，5 行表格完整；窄窗 document.scrollWidth = clientWidth = 430。采用存量事项行容器，初稿的卡片外框不另加到产品。
- 预览源为 assets/preview.html、preview.tsx、preview.config.mjs。根目录执行 `pnpm --filter @topos/plugin-calendar exec vite ../.. --config ../../openspec/changes/topos-calendar-rich-body/assets/preview.config.mjs`，打开 `/openspec/changes/topos-calendar-rich-body/assets/preview.html`，暗色加 `#dark` 后刷新。

## 已知口子

原生 RTF 排版转换不在本次范围；仅提取 RTF 中封装的 HTML。旧记录需要重新同步恢复格式。

早期 implementation-_.png 来自浏览器组件夹具；以下 live-_.png 是后来补齐的原生桌面证据。未声称真实 Outlook 读取成功，未将此 change 标记为可合并。

## 原生桌面验收（2026-11-02）

- 构建提交：`88e1e3da5`。Windows Tauri 调试壳 / WebView2，加载生产 app dist、真实 sidecar 与打包插件目录；独立 TOPOS_HOME 和测试工作区。验收壳启用系统标题栏，标题为「小搭 · 正文验收」，便于识别原生窗口。未使用浏览器组件夹具代替本节证据。
- 通过公开 calendarStore.importMeetings 导入三个脱敏合成会议，覆盖五行表格、列表、链接、rowspan/colspan 与无 HTML 纯文本。此过程验证存储到原生显示，不代表真实 Outlook COM 读取。
- [亮色原生窗口](assets/live-light-88e1e3da5.png)：表格五行对齐，列表、主题及链接完整显示。
- [暗色原生窗口](assets/live-dark-88e1e3da5.png)：正文、表头、边框与链接可辨认。
- [815 × 930 窄窗](assets/live-narrow-88e1e3da5.png)：侧栏展开时表格仍完整可读，工具栏正常换行；滚动后合并行列及纯文本换行可读。
- [合并单元格与纯文本](assets/live-merged-88e1e3da5.png)：合并行列保留，纯文本换行保留，未重复输出富文本对应的纯文本。
- 单击入会链接后观察到 Chrome 窗口；随后 Computer Use 无法可靠确定浏览器 URL，终止该轮操作。未将外部页面最终落地或原生键盘链接操作记为通过；事件行为由既有自动化用例覆盖。
- 本机无经典 Outlook COM 接口；用户确认真实同步在另一台电脑。仍需在那里重新同步已有会议，确认原记录获得 notesHtml、无重复事项，并核对原始表格与入会链接。
- 当前源码受影响验证回执：474 条通过、7 条平台跳过；原生构建成功。正式设备评审与 PR 报告另行记录。

## 最新主干上的复核

- 基线更新为 `6c7083206`，验收构建为 `67f83d7e5`；原生壳与宿主源码相对旧验收构建无变化，重新生成生产前端和运行时包树、整理插件目录并重启隔离原生应用。
- 本轮有效真机证据：[亮色](assets/live-light-67f83d7e5.png)、[暗色](assets/live-dark-67f83d7e5.png)、[815 × 930 窄窗](assets/live-narrow-67f83d7e5.png)。表格仍完整对齐。上节 88e1e3da5 图片仅保留为 rebase 前的历史记录。
- 新基线受影响验证命令 `pnpm verify:affected` 退出码 0，474 条通过、7 条平台跳过；另行复跑正文组件 4 条用例全部通过。
- `prepare-bundle.mjs` 首次整理插件目录因运行中的测试进程占用 koffi.node 失败；结束本任务的隔离进程后重新执行退出码 0。随后重新启动并实拍上述三图。
- 真实 Outlook 读取、去重与真实入会链接按用户决定延后，不计作本机通过项目。原生链接最终落地和键盘操作未单独记为通过，相关事件委派、修饰键与失败重试有自动化行为覆盖。

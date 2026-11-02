# 任务

- [x] 初稿图片、设计与 spec 归档，独立提交 19fa3b72a。
- [x] 读取、导入、显示行为用例先红后绿。
- [x] 完成富文本读取、存储与正文渲染接线。
- [x] 类型、lint、构建、包级测试与变异验证。
- [x] Sumi 最终检查：check#r20261102020542363-c92c24，delta PASS。
- [x] 亮暗与窄窗实际组件对照。
- [ ] 原生桌面及真实 Outlook 验收。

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

当前截图来自浏览器组件夹具，不是原生桌面证据。原生开发启动脚本在 Windows 返回 `spawn pnpm ENOENT`；本机另有其他任务的原生应用运行，本次未替换其构建或数据。未声称真实 Outlook 读取成功，未将此 change 标记为可合并。

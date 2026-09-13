# 任务

## 1. 文本与代码预览

- [x] 媒体类型不可靠时按文件名识别 Markdown 与常规代码文件
- [x] Markdown 复用现有静态渲染器，代码与普通文本保留可复制原文
- [x] 对话信息流中的 HTML 预览拥有独立最小视口，并由真实浏览器用例防止 iframe 塌为 1px
- [ ] 为超大文本增加分段取回与截断提示，避免 base64 全量进入 webview

## 2. 浏览器预览

- [ ] 协议次版本：增加 `preview.requested` agent 事件与编解码用例
- [ ] 桌面组合根：提供 `browser_preview` 工具并验证 URL
- [ ] App：文件/浏览器共用右侧预览状态，补导航、刷新、外部打开与错误降级
- [ ] Tauri：收窄 CSP 与 iframe sandbox，覆盖回环地址和被禁止嵌入的站点
- [ ] 真实环境冒烟：启动本地预览服务，工具请求后右侧面板自动打开

## 3. Office/PDF 提供方

- [ ] 协议次版本：`ArtifactPreview.resource` 定位符
- [ ] 宿主：带版本的预览缓存和授权读取端点
- [ ] PDF 直接提供方
- [ ] LibreOffice DOC/DOCX/PPT/PPTX 转 PDF 提供方及资源上限
- [ ] XLS/XLSX 安全 HTML 提供方，覆盖多工作表、合并单元格与大表虚拟滚动
- [ ] 提供方缺失、转换失败、超限时的降级与诊断

## 4. ~~多 Agent 会话~~（已撤销，2026-09-01）

**整节作废，已实现的部分全部删除。** 理由见 `proposal.md` 的「撤销：第四阶段」。

- [x] 删除 `@topos/host` 的九个 `collaboration-*` 模块与三个 RPC
- [x] 删除 `agent_message` 工具与运行级协作认领源
- [x] 删除 `@topos/app` 的运行干预面板、`useCollaboration` 与那条 2 秒全量轮询
- [x] 保留 `UserMessageEvent.collaborationMessageId` 与协议次版本 22 的说明（只增不减），
      两处各留一条后记说明它今天没有生产者是裁决而非遗漏
- [x] 团队 D5「成员之间只经黑板」恢复为唯一有效裁决

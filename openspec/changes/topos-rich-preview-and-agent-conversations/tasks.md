# 任务

## 1. 文本与代码预览

- [x] 媒体类型不可靠时按文件名识别 Markdown 与常规代码文件
- [x] Markdown 复用现有静态渲染器，代码与普通文本保留可复制原文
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

## 4. 多 Agent 会话

- [ ] 协议次版本：参与者、消息与投递状态事件
- [ ] 会话级只追加消息存储与投递 broker
- [ ] `collaboration.send/list/history` 宿主 RPC
- [ ] `agent_message` 工具及轮次边界收件箱投影
- [ ] 子代理、团队成员生命周期与参与者状态对齐
- [ ] 协作会话面板、参与者列表、`@` 选择与编辑器附件复用
- [ ] 并发、重启恢复、终态接收者、权限与投递失败端到端用例

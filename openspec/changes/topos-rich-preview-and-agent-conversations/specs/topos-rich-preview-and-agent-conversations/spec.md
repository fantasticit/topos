# 规格

### Requirement: 文本类产物可直接预览

系统 SHALL 按媒体类型识别文本；媒体类型不能说明内容可读时，SHALL 按文件名识别 Markdown
与常规代码。未知二进制格式 SHALL 降级而不是尝试解码。

#### Scenario: 代码产物被标成通用二进制

- **GIVEN** 一件名为 `view.tsx`、媒体类型为 `application/octet-stream` 的产物
- **WHEN** 用户打开预览
- **THEN** 界面显示可复制的源码文本

### Requirement: 格式转换保持可插拔

系统 SHALL 通过预览提供方处理 Office/PDF，不得在 core 内置格式转换器。提供方不可用或失败
时 SHALL 保留名称、类型、大小与取回动作。

### Requirement: 运行时可请求右侧浏览器预览

桌面宿主 SHALL 提供显式 URL 预览能力。合法请求 SHALL 在当前对话右侧打开；不允许嵌入时
SHALL 保留系统浏览器出口。系统不得通过扫描日志或命令输出猜测 URL 预览意图。

### Requirement: 用户与 Agent 可定向通信

用户与当前活跃的 Agent SHALL 能按参与者标识发送消息。Agent 之间 SHALL 能通过同一消息
broker 定向发送。进入模型请求的消息 MUST 已经持久化，并且 MUST 在轮次边界投递。

#### Scenario: 用户追问正在运行的子代理

- **GIVEN** 当前会话中有一个仍在运行的子代理
- **WHEN** 用户在协作会话中 `@` 该子代理并发送消息
- **THEN** 消息先写入账本，再在该子代理下一轮安全边界投递
- **AND** 主对话不复制该协作线程的全部正文

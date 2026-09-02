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

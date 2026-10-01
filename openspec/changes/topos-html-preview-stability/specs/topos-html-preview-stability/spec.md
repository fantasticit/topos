# HTML 文件预览稳定性规格

## 屏幕 v1 · 稳定缩放与居中模式工具栏

- 版本：v1
- 日期：2026-09-30
- 状态：已实现
- 设计源：`../../assets/html-preview-stability-v1.html`

![亮色设计](../../assets/html-preview-stability-v1-light.png)

![暗色设计](../../assets/html-preview-stability-v1-dark.png)

## Requirement: HTML 预览使用稳定的尺寸基准

### Scenario: 动态页面交替上报宽度

- **GIVEN** 同一份 HTML 已建立有效固有宽度
- **WHEN** 页面因脚本或响应式重排继续上报更小宽度
- **THEN** 预览保持既有 iframe 宽度与缩放比例
- **AND** 页面不在不同缩放比例之间持续变化

### Scenario: 页面异步展开更宽内容

- **WHEN** 同一份 HTML 上报大于既有基准的有效宽度
- **THEN** 预览采用新的更大宽度作为稳定基准
- **AND** 后续较小宽度不反向收缩该基准

### Scenario: 打开另一份 HTML

- **WHEN** 预览内容或预览地址发生变化
- **THEN** 清空上一份文件的宽度基准
- **AND** 新文件独立建立自己的稳定基准

## Requirement: HTML 预览模式工具栏居中

### Scenario: 查看任意尺寸的预览栏

- **WHEN** HTML 预览显示“适应宽度”和“原始尺寸”切换
- **THEN** 两个选项作为一个工具组在预览工作面内水平居中
- **AND** 窄栏、宽栏与文字缩放下均不与文件标题或正文重叠
- **AND** 键盘操作、可见焦点和选中语义保持可用

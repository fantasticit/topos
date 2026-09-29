# HTML 预览脚本执行

## Requirement: HTML 文档脚本在隔离预览中运行

资料库与会话中的 HTML 文件必须执行文档脚本，同时不得取得宿主页面或控制面能力。

![UX-01 动态报告预览](../../assets/html-preview-scripts-light.png)

屏幕 UX-01 · v0.1 · 2026-09-28 · 状态：初稿／待实现对照 · 设计源：
`../../assets/html-preview-scripts.html`。

### Scenario: 内联脚本生成内容

- **GIVEN** HTML 文档包含创建可见内容的内联脚本
- **WHEN** 用户在资料库或会话中打开该文件
- **THEN** 脚本生成的内容出现在预览文档内
- **AND** 预览继续默认适应当前可用宽度

### Scenario: 脚本试图访问宿主页面

- **GIVEN** HTML 文档脚本试图读取或修改父页面
- **WHEN** 预览运行该脚本
- **THEN** 浏览器沙箱阻止该访问
- **AND** 文档拿不到控制面长期凭据

### Scenario: 动态内容改变固有宽度

- **GIVEN** 预览处于「适应宽度」
- **WHEN** 文档脚本新增或调整一个宽于视口的固定画布
- **THEN** 预览按新的固有宽度重新缩放
- **AND** 应用页面不产生横向溢出

### Scenario: 预览尝试数据连接

- **WHEN** 文档脚本发起 fetch、XHR、WebSocket，或提交表单、打开窗口、跳转顶层页面
- **THEN** 预览 CSP 或 iframe 沙箱阻止该操作

### Scenario: 预览脚本导航当前 iframe

- **WHEN** 文档脚本把当前 iframe 导航到另一个地址
- **THEN** 导航不得影响宿主页面
- **AND** 该行为作为浏览器沙箱的已知边界记录，不承诺本轮能够阻止请求发出

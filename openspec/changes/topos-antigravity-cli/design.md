# Antigravity CLI 接入

## 设计 v1 · 2026-09-15 · 实现前初稿

用户要求沿用 Codex、Claude Code 接入。复用外部代理插件、两组合根、任务与会话日志，新增 `antigravity` provider，实际命令 `agy`。不是模型 HTTP transport，也不把新 CLI 冒充 Gemini。

![S1–S3 亮色局部初稿](assets/ux-light-v1.png)
![S1–S3 暗色窄窗口初稿](assets/ux-dark-v1.png)

设计源：[ux-v1.html](assets/ux-v1.html)。Operate 模式，沿用现有 ExternalAgentCenter、输入框 @ 选择与工具行。初稿不是用户逐图确认。

新安装默认提供 Codex、Claude Code、Antigravity CLI。已保存配置原样保留，通过恢复按钮加入新档案；保留 Gemini 解析和历史恢复，防止旧任务切错提供方。模型留空使用 CLI 默认，命令恢复值必须为 agy。

## 协议和装配

- 官方无界面接口：`--input-format stream-json --output-format stream-json`，stdin 写一个 user/message/content JSON 行后关闭。正文不进入 argv。恢复使用 `--conversation`，不使用最近会话。
- `init`、`step_update`、`result` 各自解释。严格核对会话身份，正文增量按 step_index 分段，result.response 仅在缺少正文流时兜底，避免重显。未知观察保留。
- 成功要求 SUCCESS 终态、有效初始化、退出码 0；失败和取消保留已产出的正文。用量优先汇总本轮 step usage，避免恢复会话累计值重复计费。
- CANCELED、INTERRUPTED 映射取消，沿用任务层的队列清理。恢复轮缺少 agent_response/checkpoint 步骤用量时不报告不完整的总量；新会话可使用结果累计量。
- 工具步骤映射现有工具行，成功写入的 TargetFile 进入现有产物校验与发布链路；工具失败不代表整轮失败。
- 本机 1.2.3 实测还会返回工具步骤 ERROR，立即闭合为工具失败，不等整轮结束后错误标成成功。
- 本机检测只查版本与必需参数，不把帮助输出当作已登录。Windows 发现 LOCALAPPDATA/agy/bin，Unix 发现 ~/.local/bin。
- 权限沿用任务授权入口；完全授权使用 dangerously-skip-permissions。受限团队调用只有在能确认 CLI 实际执行约束时才可开放，plan 是提示词模式，不冒充强制只读。

## 依据

- [官方无界面协议](https://antigravity.google/docs/cli/headless/)
- [安装与认证](https://antigravity.google/docs/cli/install/)
- [运行模式](https://antigravity.google/docs/cli/modes/)
- 本机 agy 1.2.3 的 --help（2026-09-15）：支持 input-format、output-format、conversation、effort、add-dir、mode。

## 界面验收

S1 旧配置保留；S2 恢复、修改、保存、检查、移除；S3 @ 选择、执行过程、取消与恢复。覆盖亮暗、430px 窄窗口、长名称与路径。按钮 Tab 可达，原生表单焦点不变；错误、未安装、待验证、禁用、检查中均使用既有状态控件。

## 实现验收

![亮色实现验收](assets/implementation-light-v1.png)
![暗色窄窗口实现验收](assets/implementation-dark-v1.png)

使用现有 gallery/external-agent-preview.html 加载真实组件，点击恢复 Antigravity CLI 档案，确认程序路径 agy；1100px 亮色与 430px 暗色均无横向溢出、无页面异常。保留现有通用图标，未伪造产品品牌图。

---
name: sumi-boundary
description: 开发前与用户确认边界，非交互按保守默认记录
---
<!-- generated-by: sumi update; content-hash: f7616dcbfb311081 -->

# 先与用户确认边界

需求开发、缺陷修复前 MUST 先套用 `control/rules/boundaries.md`，起草下面五节边界；只列与本任务相关、需要人拍板的条目，每条给建议默认答案。已有本任务的明确确认则直接记录。

- Codex 桌面会话有 Sumi MCP 工具时，运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary propose <草稿文件> --no-open`，用返回的会话和提案 ID 调用 `show_boundary`。用户点击确认并回传后，调用 `read_boundary_answer` 读取已保存的答案。
- 本地图形环境下的交互式 AI CLI 运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary propose <草稿文件> --wait`，等待工具调用返回已确认答案。`--no-open` 可以跳过自动打开，用户可在等待期间手动打开工具输出的地址。
- 页面提交后的结果由 Sumi 直接记录。若已保存但自动回传失败，用 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary receipt <提案ID>` 读取当前会话的结果。
- 页面交互不可用时，用宿主提问工具一次问完并附离线页面路径。没有提问工具时直接在对话询问。用户可以一次回复“按建议”、逐条修改，或把离线页面生成的五节答复复制回对话。

边界确认 MCP 服务 `sumi_boundary` 由 `node ./node_modules/@fantasticit/sumi/dist/bin.js update` 按项目 `agents` 声明的宿主自动注册（离线安装项目使用项目内 `control/bin/sumi.cjs`），不需要手工配置，入口都是相对项目的路径：

- Codex：项目级 `.codex/config.toml` 的 `[mcp_servers.sumi_boundary]`，其他内容保留。该文件只对受信任的项目生效，首次在项目目录启动 Codex 时批准信任。
- Claude Code：项目级 `.mcp.json`，并在 `.claude/settings.json` 的 `enabledMcpjsonServers` 中启用；项目文件夹未信任时该启用被忽略，需先在宿主中信任文件夹或批准服务。
- Cursor：项目级 `.cursor/mcp.json`，在 Cursor 的 MCP 设置中启用该服务。

修改注册后运行 `update --check` 可检出漂移，`doctor` 显示注册状态。宿主改动后需重新加载 MCP 或重启会话。

宿主在初始化时声明支持 MCP Apps 才会内嵌表单。宿主不支持时 `show_boundary` 自动打开浏览器答复页，并在工具调用内等待最多五分钟，返回已确认的答案；取消、超时或环境无法打开页面时提案按取消处理，改用会话内问答。提交后内嵌表单收起为“已确认（时间）”一行，浏览器页显示“已保存，可关闭此页”并尝试自动关闭。若桌面端仍无法显示或回传，使用上述 CLI 路径。

```markdown
### 支持

- <本任务支持的真实入口>。建议默认：支持；需拍板：是。

### 不处理

- <明确不实现的场景>。建议默认：不实现；需拍板：是。

### 可接受的异常

- <异常发生时的保守行为>。建议默认：本轮 blocked 并提示；需拍板：是。

### 兼容范围

- <版本、平台、旧数据>。建议默认：沿用项目声明；需拍板：是。

### 人工兜底

- <超出范围由人处理的方式>。建议默认：补写约定或 node ./node_modules/@fantasticit/sumi/dist/bin.js stop；需拍板：是。
```

采用会话内手工问答时，回答后运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary confirm <答案文件>`（答案沿用五节格式）或 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary confirm --defaults`。关联 change 的结果同步写入 design，附“确认：用户，<日期>”；没有 change 的小缺陷在 PR 描述“边界约定”小节记录确认结果，共享会话账本保留原文。

`codex exec`、CI、编排方代派等非交互运行无法提问时，按常设边界和保守默认起草，用 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary confirm --unconfirmed` 标注“确认：未经用户确认（非交互运行）”后继续。未确认只在简报和 pr-report 展示，不使检查 fail/blocked，不是审批。编辑前只要求已有记录；纯格式、文档等用 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary skip --reason "原因"`。

实现前读边界；约定外不实现，记入后续或请求人补充约定。人可随时 `node ./node_modules/@fantasticit/sumi/dist/bin.js stop "原因"`，`node ./node_modules/@fantasticit/sumi/dist/bin.js resume` 恢复。熔断后报告卡点与边界建议，保留人决定停或继续的权力。

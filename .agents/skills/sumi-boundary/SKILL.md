---
name: sumi-boundary
description: 开发前与用户确认边界，非交互按保守默认记录
---
<!-- generated-by: sumi update; content-hash: d7fa1ef2f010d41d -->

# 先与用户确认边界

需求开发、缺陷修复前 MUST 先套用 `control/rules/boundaries.md`，起草下面五节边界；只列与本任务相关、需要人拍板的条目，每条给建议默认答案。已有本任务的明确确认则直接记录。

- Codex 桌面会话有 Sumi MCP 工具时，运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary propose <草稿文件> --no-open`，用返回的会话和提案 ID 调用 `show_boundary`。用户点击确认并回传后，调用 `read_boundary_answer` 读取已保存的答案。
- 本地图形环境下的交互式 AI CLI 运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary propose <草稿文件> --wait`，等待工具调用返回已确认答案。`--no-open` 可以跳过自动打开，用户可在等待期间手动打开工具输出的地址。
- 页面提交后的结果由 Sumi 直接记录。若已保存但自动回传失败，用 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary receipt <提案ID>` 读取当前会话的结果。
- 页面交互不可用时，用宿主提问工具一次问完并附离线页面路径。没有提问工具时直接在对话询问。用户可以一次回复“按建议”、逐条修改，或把离线页面生成的五节答复复制回对话。

Codex 使用本地 stdio MCP。将下列配置中的路径替换为项目的 Sumi 入口及项目根目录，添加到 Codex 的 MCP 配置，并重新加载 MCP。每个接入口只处理 `cwd` 绑定的项目。

```toml
[mcp_servers.sumi_boundary]
command = "node"
args = ["/绝对路径/项目/node_modules/@fantasticit/sumi/dist/bin.js", "boundary", "mcp"]
cwd = "/绝对路径/项目"
```

离线安装项目使用项目内 `control/bin/sumi.cjs` 的绝对路径。若桌面端无法显示或自动回传，使用上述人工路径。CLI 工具调用最多等待五分钟，宿主需允许进程监听回环地址。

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

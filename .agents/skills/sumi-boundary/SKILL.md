---
name: sumi-boundary
description: 开发前与用户确认边界，非交互按保守默认记录
---
<!-- generated-by: sumi update; content-hash: f0fd6a97e14294f5 -->

# 先与用户确认边界

需求开发、缺陷修复前 MUST 先套用 `control/rules/boundaries.md`，起草下面五节边界；只列与本任务相关、需要人拍板的条目，每条给建议默认答案。运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary propose <草稿文件>`，CLI 生成并自动打开可交互的确认页（无图形环境只打印路径，`--no-open` 可关闭），用户可在页面上逐条选择“按建议”或写下答案，复制生成的“边界确认答复”粘贴回对话。按输出用宿主提问工具（如 AskUserQuestion）一次性问完，附页面路径；没有工具直接在对话提问。用户可一次回复“按建议”、逐条修改或粘贴页面答复，不多轮追问；粘贴的答复即五节答案原文，存为答案文件后 confirm。已有本任务的明确确认则直接记录，不重复提问。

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

回答后运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary confirm <答案文件>`（答案沿用五节格式）或 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary confirm --defaults`。关联 change 的结果同步写入 design，附“确认：用户，<日期>”；没有 change 的小缺陷在 PR 描述“边界约定”小节记录确认结果，共享会话账本保留原文。

`codex exec`、CI、编排方代派等非交互运行无法提问时，按常设边界和保守默认起草，用 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary confirm --unconfirmed` 标注“确认：未经用户确认（非交互运行）”后继续。未确认只在简报和 pr-report 展示，不使检查 fail/blocked，不是审批。编辑前只要求已有记录；纯格式、文档等用 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary skip --reason "原因"`。

实现前读边界；约定外不实现，记入后续或请求人补充约定。人可随时 `node ./node_modules/@fantasticit/sumi/dist/bin.js stop "原因"`，`node ./node_modules/@fantasticit/sumi/dist/bin.js resume` 恢复。熔断后报告卡点与边界建议，保留人决定停或继续的权力。

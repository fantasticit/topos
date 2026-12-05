---
name: sumi-boundary
description: 开发前与用户对齐需求和边界，非交互按保守默认记录
---
<!-- generated-by: sumi update; content-hash: 8c2ea1e93e3fc889 -->

# 开发前对齐边界

需求开发、缺陷修复前先与用户对齐，再改代码。已有明确结论时直接记录。

## 对齐

1. 先查代码、规格和 `control/rules/boundaries.md`。能查明的事项自行核实。
2. 用三行复述要做的事、完成标志、明确不做的事，顺带说明现有代码哪里已部分解决、不做会怎样，不单独提问，请用户确认或更正。无需用户决定时，到此结束问答。
3. 只问会改变实现的决定，一次一题。先说明具体场景，再给两到三个选项和各自后果。标出推荐项且不预选。根据当前回答追问依赖它的决定。宿主有提问工具就用它，例如 Claude Code 的 `AskUserQuestion`。否则在对话中提问。
4. 能完整复述且没有未决决定时结束问答。需要问五题以上时，说明任务过大，先与用户拆分。

## 记录

用五节记录结论。每条写明来源，用户的决定标为“来源：用户选择”，其余标为“来源：常设边界”或“来源：默认假定”。同一条目改判时沿用原条目正文。

```markdown
### 支持

- <条目>。结论：<支持的入口和场景>。来源：用户选择。

### 不处理

- <条目>。结论：<明确排除的场景>。来源：常设边界。

### 可接受的异常

- <条目>。结论：<异常时的行为>。来源：默认假定。

### 兼容范围

- <条目>。结论：<版本、平台或旧数据范围>。来源：常设边界。

### 人工兜底

- <条目>。结论：<需要人的操作>。来源：常设边界。
```

运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary confirm <记录文件>`。关联变更时写入 `design.md` 的“支持范围”并按小节合并，记录确认日期。无关联变更时，在 PR 描述的“边界约定”小节记录。最后用一句话告知沿用几条常设边界。

非交互运行时按常设边界与保守默认写记录，运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary confirm <记录文件> --unconfirmed` 后继续。未确认状态在简报和 PR 报告中展示。纯文档或格式改动用 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary skip --reason <原因>`。编辑前的 hook 只检查已有记录。

实现前读取已记录的边界。遇到范围外的事项，记入后续或请用户补充。用户可用 `node ./node_modules/@fantasticit/sumi/dist/bin.js stop <原因>` 停止，用 `node ./node_modules/@fantasticit/sumi/dist/bin.js resume` 恢复。

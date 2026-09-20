# 规格：自建 Agent 与小队的身份

## ADDED 自建 Agent 带得出头像、擅长领域与试试这样问我

`AgentProfile` 有 `avatar`、`tags`、`quickPrompts` 三格可选数据。三格都留空时，
盘上那份档案里不出现对应的键。

## ADDED 头像上传落在工作区，且受宿主约束

上传只接受 PNG / JPEG / WebP，单张不超过 512 KB；两条都由宿主判定，
界面那一道只是提示。文件落在 `<工作区>/agents/avatars/<id>.<ext>`
与 `<工作区>/teams/<name>/avatar.<ext>`。

## ADDED 「/」召唤目录里自建与随仓同一张卡

同一张卡渲染两个来源。没设头像的按名称生成字母头像，
**目录卡上不出现任何表示"没设头像"的标记**。

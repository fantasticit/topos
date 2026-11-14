# 对话里的 GitHub 仓库

2026-11-14 · UX v1 初稿 · [设计源](../../assets/render.py)

![S1 议题列表](../../assets/s1-light.png)
![S2 查看详情并启动修复](../../assets/s2-dark.png)
![S3 窄窗连接入口](../../assets/s3-narrow.png)

- S1：当前 Git 仓库关联 GitHub 后，可分别浏览 Issue 和 PR。切换仓库或会话不复用旧结果。
- S2：可查看原文，选择 Claude Code 或 Codex 后启动本地修复。Issue 以选定仓库当前分支为起点；PR 须从核对过的源提交开始。可查看进度、取消和审阅差异。
- S3：未配置连接、仓库未关联、权限不足、结果为空或代理不可用各有明确状态和恢复动作。凭据不回显，任务不自动写回 GitHub。

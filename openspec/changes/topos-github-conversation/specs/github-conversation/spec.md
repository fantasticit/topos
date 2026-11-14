# 对话里的 GitHub 仓库

2026-11-14 · UX v1 初稿 · [设计源](../../assets/render.py)

![S1 议题列表](../../assets/s1-light.png)
![S2 查看详情并启动修复](../../assets/s2-dark.png)
![S3 窄窗连接入口](../../assets/s3-narrow.png)

- S1：当前 Git 仓库关联 GitHub 后，可分别浏览 Issue 和 PR。切换仓库或会话不复用旧结果。
- S2：可查看原文，选择 Claude Code 或 Codex 后启动本地修复。Issue 以选定仓库当前分支为起点；PR 须从核对过的源提交开始。可查看进度、取消和审阅差异。
- S3：未配置连接、仓库未关联、权限不足、结果为空或代理不可用各有明确状态和恢复动作。凭据不回显，任务不自动写回 GitHub。

## UX v2 初稿

2026-11-14 · [设计源](../../assets/render-v2.py)

![S4 独立页签列表](../../assets/v2-list.png)
![S5 窄窗详情](../../assets/v2-detail.png)
![S6 仓库未关联](../../assets/v2-empty.png)

S4 验收独立页签、列表切换和分页；S5 验收长 Markdown、原文、固定修复区、键盘返回；S6 验收首次设置及失败恢复。亮暗主题均使用宿主外观，窄窗控件随宽度换行。

## UX v3 初稿

2026-11-14 · [设计源](../../assets/render-v3.py)

![S7 长列表和分页](../../assets/v3-ink-light.png)
![S8 长正文和修复操作](../../assets/v3-ink-dark.png)

长列表和详情必须可用滚轮及键盘浏览。分页和修复入口留在视口内。内置亮暗主题的交互主色采用墨色，选中状态有形状与文本提示。

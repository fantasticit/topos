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

## UX v4 初稿

2026-11-14 · [设计源](../../assets/render-v4.py)

![S9 紧凑列表](../../assets/v4-list.png)
![S10 窄栏载入](../../assets/v4-loading.png)

S9 验收同工作区跨会话和重启恢复、不同工作区隔离、仓库更换与取消、键盘打开详情并返回。S10 验收暗色窄栏静态占位，识别失败可重试，无有效仓库时可选择，远端数据错误时可打开连接设置。分页固定，长标题换行。

## UX v6 已确认

2026-11-14 · [设计源](../../assets/github-sidebar-v6-preview.jsx.txt)

![S11 列表与后台更新](../../assets/github-sidebar-v6.png)
![S12 首次载入](../../assets/github-sidebar-v6-loading.png)

验收首次慢请求只有一个加载反馈，已访问的 Issue 与 PR 分别恢复页码和滚动，从详情返回恢复焦点。后台更新失败时保留条目且可重试，授权失效后重新连接。检查亮暗配色、窄栏长文本、键盘入口和减少动态效果。

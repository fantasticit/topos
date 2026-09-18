# 修复记录

- [x] 根因调查与失败复现（diagnosis.md，新增 6 例中 5 红）。
- [x] S1/V1 初稿与 spec 就绪，界面尚未修改，无待确认授权决策。
- [x] 修复失败诊断、兼容检查与生产调用接线：两个宿主共用 createExternalAdapters，任务结算有失败原因兜底。
- [x] 候选与独立会话采用一致的不可用判据：unavailableReason，鼠标与键盘同时防护。
- [x] 回归、类型、lint、变异、真实进程冒烟与界面对照；具体证据与基线失败见 verification.md。
- [x] 独立 reviewer 审查范围、接线、行为与事前 UX 归档，无功能性阻断；尾部空白已修正。

本任务续用独立 worktree `codex-audit-agent-compatibility`。

## 已知口子

- 插件整包测试在当前 Windows 环境仍有 5 条既有 POSIX 路径假设失败；不属于本次引入，未修改或跳过这些用例。
- 没有安装并联调历史发行版，也未运行付费模型任务；用真实受管子进程模拟版本能力与启动错误，另核对本机现有 Claude/Gemini 帮助能力。

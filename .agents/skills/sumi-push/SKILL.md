---
name: sumi-push
description: 推送前使用：按推送门禁的档位在工作区运行检查并完成评审，再 git push
---
<!-- generated-by: sumi update; content-hash: bbf26895a06136a6 -->

# 推送前（推送门禁）

推送时 pre-push hook 运行 `node ./control/bin/sumi.cjs gate`：先判断这次推送是否需要人工确认（control 变更、删除或强制更新 ref 等），需要而未确认时立即拒绝、不运行检查；确认后重新推送，在被推送提交的独立检出中运行检查，或复用本机同 head、base、档位的推送门禁成功缓存。`SUMI_GATE_NO_CACHE=1 git push` 可强制现场重跑；项目可配置 `gate.cache: false` 永久关闭复用。PR 报告始终现场运行，不复用门禁缓存。门禁不派发评审、不做人工确认，所以评审要在推送前于工作区完成，人工确认由用户完成。

1. 读 `control/config.yaml` 的 `gate.tier`（未配置时为最低档位）。
2. 运行 `node ./control/bin/sumi.cjs run check --tier <该档位>`。分支还没有上游时，工作区与门禁都以与远端默认分支的合并基础为基准，评审范围一致；分支已推送过时，门禁只看新增提交，工作区评审的范围（如配置基准下相对主干的全部改动）覆盖它且内容一致时，门禁直接复用，不必按门禁的基准再评审一遍。
3. 简报中的评审派发动作（`node ./control/bin/sumi.cjs submit <运行> <步骤> --ticket <t>`）：用全新上下文的子代理，按派发动作给出的评审请求逐条评审（只评审、不修改代码），结果写入指定文件，再运行给出的 `node ./control/bin/sumi.cjs submit` 命令；然后重跑第 2 步。评审不通过时，按 findings 修改代码后重跑。
4. 第 2 步通过后再 `git push`。门禁拒绝时按它的提示处理：
   - 提示在工作区运行某条 `node ./control/bin/sumi.cjs run …`（带 `--base <基准>` 或 `--all`）时，原样运行并完成待处理项，再推送同一提交；
   - 需要人工确认（`node ./control/bin/sumi.cjs approve <请求 id>`）时停下，请用户在自己的终端执行，确认后再推送同一提交（此时才运行检查）。
5. 用户要求创建 PR 或向已有 PR 分支推送时，当前 PR 头提交的 Sumi 审查报告是工作流的必需产物：PR 可访问后直接运行 `node ./control/bin/sumi.cjs pr-report <PR 号>`，无需为同一 PR 工作流再次请求评论发布授权。同一 PR 再次运行会更新原评论。
   - 命令提示有待处理项时，按提示在工作区运行给出的命令（带 `--base <合并基础>`）完成评审，再重新运行；
   - 只有报告成功发布并绑定当前 PR head 后才可宣告 PR 工作流完成；报告缺失、过期或发布失败时不得结束；
   - PR 头提交变化后，旧报告立即过期，必须对新 head 重新运行 `node ./control/bin/sumi.cjs pr-report`；
   - 只在用户要求或确有必要（例如需要展示 UI 改动效果）时用 `--attach <文件>[#说明]` 附加截图或录屏，需要 gh ≥ 2.100；
   - Claude Code、Codex 与 Cursor 的停止阶段 hook 仅在本地 HEAD 与开放 PR head 一致且报告缺失或过期时给一次自动补救提醒，不会代替代理发布。`gh` 登录/网络故障、同名 PR 头提交不符或自动补救失败时，停下并向用户报告具体未完成项；不要反复回复或擅自切换、推送提交。
6. 不要替用户运行 `node ./control/bin/sumi.cjs approve` 或 `node ./control/bin/sumi.cjs unlock`，不要用 `--no-verify`、`HUSKY=0` 等方式绕过 hook。

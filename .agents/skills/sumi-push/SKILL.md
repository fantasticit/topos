---
name: sumi-push
description: 推送前使用：按推送门禁的档位在工作区运行检查并完成评审，再推送到 PR 分支
---
<!-- generated-by: sumi update; content-hash: 18be6cf3f99f3981 -->

# 推送前（推送门禁）

推送时 pre-push hook 运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js gate`：在被推送提交的独立检出中运行检查，或复用本机同 head、base、档位的推送门禁成功缓存。control 变更、强制更新或删除 ref 会列入门禁输出。强推不改变门禁结论。`SUMI_GATE_NO_CACHE=1 git push --set-upstream <远端> HEAD:<PR 分支>` 可强制现场重跑；项目可配置 `gate.cache: false` 永久关闭复用。PR 报告在同范围有成功门禁缓存时复用并标注来源；需要现场重跑时使用 `node ./node_modules/@fantasticit/sumi/dist/bin.js pr-report <PR 号> --force`。门禁不派发评审，所以评审要在推送前于工作区完成。

本项目要求所有推送按配置的 runtime 档验收，已通过依赖补丁禁用 `node ./node_modules/@fantasticit/sumi/dist/bin.js push --draft` 的 delta 草稿快捷入口；该入口在查询 GitHub 或执行 Git 推送前返回失败。需要草稿 PR 时，先按以下流程完成评审和正常 Git 推送，再使用 `gh pr create --draft --repo <中心仓> --head <来源分支>`；Fork 工作流的来源分支写为 `<个人账号>:<PR 分支>`。以下 `<远端>` 与 `<PR 分支>` 始终指实际 Git 推送目标，中心仓与来源账号按项目 Git 工作流确定。

1. 读项目配置的 `gate.flow` 与 `gate.tier`。流程未配置时为 `check`，档位未配置时为最低档位。
2. 运行 `gate.flow` 指定的流程，即 `node ./node_modules/@fantasticit/sumi/dist/bin.js run <gate.flow> --tier <gate.tier>`。分支还没有上游时，工作区与门禁都以与远端默认分支的合并基础为基准；已有开放 PR 时，推送门禁使用 PR 合并基础，与 `pr-report` 的完整 PR 范围一致。门禁提示带 `--base` 的工作区命令时，以该基准完成评审。
3. 派发评审前先自查：对简报待评审的每个准则条目，按 `node ./node_modules/@fantasticit/sumi/dist/bin.js task --full --select <条目 ID>` 给出的原文（通过标准）逐条核对本次改动，先判断发现是否在声明支持范围内，再给 blocking 或 follow-up 分级。只有真实入口可达、范围内且影响正确性、数据或安全的问题阻断。范围外、远端边界和人为异常归 follow-up，不要为了找到问题而构造人为异常状态；在支持范围内核对输入与漏改的调用方；在声明的支持范围内找出同类情形一并处理；范围外的情形记为后续，不在本次改动中处理。启发式实现（按命令文本、路径模式推断）先在规格中写明支持范围和范围外的保守处理，只在支持范围内补反例。能自己发现的问题先修掉并重跑第 2 步，再派发，避免反复返工。
4. 简报中的评审批次派发动作按组执行。每组一个全新上下文的子代理，提示词保留 `SUMI_REVIEW_REQUEST=<批次绝对路径>` 标记。Claude 用固定的 `sumi-review` 子代理类型；若当前会话尚未加载该类型，使用普通子代理继续，重启会话后可启用轻量接线。只读请求文件，按需扩读源码，不必读取 AGENTS.md 与规则全文。按批次逐份评审，每个维度分别判断并写入各自的结果文件，再逐个运行给出的 `node ./node_modules/@fantasticit/sumi/dist/bin.js submit` 命令。剩余待提交数归零后重跑第 2 步一次。显示“等待提交 <票据>”时等待原代理完成；确认原代理丢失后，按简报中的接手请求路径沿用原票继续，不自动重新签票或重复派发。独立复核注明目标厂商、模型与策略时，必须在启动子代理前按该要求选模型。相同 HEAD、源码快照、测试计划和配置下，`core/test-affected` 会复用已通过的测试批次；这些条件变化或批次未通过时才重跑对应批次。评审不通过时，按指出的问题修改代码后重跑；只改了问题所在的文件时，下一轮只复评不通过的条目。同一条目连续 `review.maxRounds`（默认 3）轮不通过后，新发现须给出真实入口及命令或测试的复现证据才能作为 blocking，否则自动归 follow-up。已确认 blocking 保持原语义。后续事项在简报与 PR 报告中列出。同一评审条目三轮仍不通过时停下报告卡点，不要继续自动循环。
   子代理必须从派发动作写明的项目目录启动：提交命令用相对路径，宿主 hook 按线程目录加载，起在主工作区而运行在 worktree（或相反）时会提交到另一个仓库或收不到 hook 事件。Claude Code 与 Cursor 派发前确认子代理的工作目录，Codex 从该目录开新线程，事后 `cd` 或 `workdir` 参数都不算。
   同一次运行有多个待评审维度时按批次分组合并派发，同组一个代理。各准则结论独立。漏检审查（omission）不能与首轮评审同一代理，独立复核同样另派不同上下文。
5. 第 2 步通过后，先核对当前本地分支名与目标 PR 分支名。同名时运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js gate <远端> --preflight`，按提示完成缺失评审和工作区命令后重跑；预检退出 0 且 `uncertain: true` 时由实际推送门禁核验。异名时不使用自动预检，先运行 `git push --dry-run <远端> HEAD:refs/heads/<PR 分支>`，让真实 pre-push 钩子按目标引用解析基准与验收范围；按门禁给出的工作区命令（包括 `--base <基准>` 或 `--all`）完成检查及评审，再重跑同一 dry-run。对应路径通过后，运行 `git push --set-upstream <远端> HEAD:refs/heads/<PR 分支>` 推送同一提交。
   无引用更新时，Git 不会提供待验收引用；重复推送的成功退出不能作为新验收回执。无论是否更新引用，都必须先取得第 2 步当前提交的 runtime 结论，并在第 6 步发布和回读当前 PR head 的报告，才可宣告 PR 工作流完成。
   创建 PR、推送、更新 PR 不运行 full。仅在用户明确要求发布或要求运行 full 时运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js run <gate.flow> --tier full`，默认按影响范围执行测试、覆盖率、安全与漏检评审。发布时运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js run check --all --tier full`，执行全仓测试和覆盖率。
6. 用户要求创建 PR 或向已有 PR 分支推送时，当前 PR 头提交的 Sumi 审查报告是工作流的必需产物：PR 可访问后直接运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js pr-report <PR 号>`，无需为同一 PR 工作流再次请求评论发布授权。同一 PR 再次运行会更新原评论。
   - 命令提示有待处理项时，按提示在工作区运行给出的命令（带 `--base <合并基础>`）完成评审，再重新运行；
   - 设备验收分两阶段：推送前的独立评审核查当时可取得的证据，明确列出需要推送后验收的真实服务路径；推送后由 `pr-report` 校验 GitHub 当前 head/base、发布报告并从 GitHub 回读本次完整评论。只有报告结论通过、回读成功且报告绑定当前 PR head 后才可宣告 PR 工作流完成；报告缺失、过期、未通过、发布或回读失败时不得结束；
   - PR 头提交变化后，旧报告立即过期，必须对新 head 重新运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js pr-report`；
   - 只在用户要求或确有必要（例如需要展示 UI 改动效果）时用 `--attach <文件>[#说明]` 附加截图或录屏，需要 gh ≥ 2.100；
   - Claude Code、Codex 与 Cursor 的停止阶段 hook 仅在本地 HEAD 与开放 PR head 一致且报告缺失或过期时给一次自动补救提醒，不会代替代理发布。`gh` 登录/网络故障、同名 PR 头提交不符或自动补救失败时，停下并向用户报告具体未完成项；不要反复回复或擅自切换、推送提交。
7. 合并或变基主干出现冲突时，不要手工合并 Sumi 生成的文件（带 `content-hash` 头的 AI 工具技能和命令、入口文档的约束清单）：任取一侧解决冲突，再运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js update` 重新生成。升级后残留的旧 launcher 也由 `node ./node_modules/@fantasticit/sumi/dist/bin.js update` 清理。
8. 不要用 `--no-verify`、`HUSKY=0` 等方式绕过 hook。

OpenSpec `tasks.md` 的“已运行测试”勾选只记录历史完成状态，不代表当前 HEAD 的验证回执。评审只把本次流程 `review/validation` 中通过的套件写入 `testEvidence`；任务清单需要证明当前执行时，以该回执为准。

评审意见只修阻断项；评审建议的新抽象、额外防御、配置项与范围外边界记为后续，不在修复轮中实现。修复轮只改失败结论涉及的文件。不为假设的场景增加抽象、配置开关、重试、锁或缓存；需要时由真实反例或用户要求驱动。
完成后提示可用 `node ./node_modules/@fantasticit/sumi/dist/bin.js view pr <PR 号>` 查看同一报告的离线 HTML。

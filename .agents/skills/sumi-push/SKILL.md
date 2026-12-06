---
name: sumi-push
description: 推送前使用：按推送门禁的档位在工作区运行检查并完成评审，再 git push
---
<!-- generated-by: sumi update; content-hash: 7ee2fd13d94e0b03 -->

# 推送前（推送门禁）

推送时 pre-push hook 运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js gate`：在被推送提交的独立检出中运行检查，或复用本机同 head、base、档位的推送门禁成功缓存。control 变更、强制更新或删除 ref 会列入门禁输出。强推不改变门禁结论。`SUMI_GATE_NO_CACHE=1 git push` 可强制现场重跑；项目可配置 `gate.cache: false` 永久关闭复用。PR 报告在同范围有成功门禁缓存时复用并标注来源；需要现场重跑时使用 `node ./node_modules/@fantasticit/sumi/dist/bin.js pr-report <PR 号> --force`。门禁不派发评审，所以评审要在推送前于工作区完成。

一份内容只检查一轮：权威结果是工作区按 `gate.flow`、`gate.tier` 和相同基准、标签通过的 `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`。源码和身份不变时，提交前检查显示“已由运行 <ID> 覆盖”，推送门禁和 `pr-report` 按提交树复用该运行，不分别重跑。工作区默认基准会读取本地已缓存的开放 PR 信息、登记目标或长期分支增量信息，不联网。能力不可用时退回原规则，届时按预检给出的命令补齐范围。

评审尚未完成且需要先建草稿 PR 时，运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js push --draft [远端] [--base <目标分支>] [--title <标题>] [--body-file <文件>]`；PR 目标不是默认分支时带上 `--base`。草稿推送需在项目配置中设置 `gate.draftTier`（如 `delta`）开启，其值须属于项目 `tiers`；门禁按被检提交的草稿档位验收。草稿推送会设置同名远端分支的上游；不支持推送到与本地分支不同名的远端分支，需要时用普通推送。随后在工作区完成评审，再运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js pr-report <PR 号>` 补发检查报告。PR 转为待审后，按以下流程完成门禁，直接用 `git push` 推送。

1. 读项目配置的 `gate.flow` 与 `gate.tier`。流程未配置时为 `check`，档位未配置时为最低档位。
2. 准备首次创建 PR 时，先运行 `git config branch.<当前分支>.gh-merge-base <目标分支>`，默认目标 main 也登记；或用 `node ./node_modules/@fantasticit/sumi/dist/bin.js push --draft --base <目标>`。随后运行工作区检查；普通工作区未给 `--tier` 时默认采用门禁档位，显式档位优先，提交前运行不受影响。默认基准和标签与门禁共用计算，无需自行补一份 `--base`。也可先用 `node ./node_modules/@fantasticit/sumi/dist/bin.js gate --preflight` 刷新 PR 信息；已有匹配通过记录时预检直接提示可推送，不再重跑。没有可复用结果时只跑预检给出的那一条命令，不另开仅标签不同的检查。已有开放 PR 时采用 PR 合并基础；登记目标时采用与该目标的合并基础；未登记目标的已有分支快进推送（如直接推送 `demo`）保持增量。显式 `--base <ref>` 或项目配置的 `base` 仍优先，自动能力失败时按原规则回退。

   没有 gh、只有 git 时：检查、提交与推送照常进行，门禁会提示未能查询开放 PR 并按分支目标验收。PR 目标不是默认分支（如 `demo`）时，必须先运行 `git config branch.<当前分支>.gh-merge-base <目标分支>`，否则工作区与门禁都按默认分支或增量计算范围。草稿推送与 `node ./node_modules/@fantasticit/sumi/dist/bin.js pr-report` 需要 gh，没有 gh 时在网页上创建 PR。

3. 派发评审前先自查：对简报待评审的每个准则条目，按 `node ./node_modules/@fantasticit/sumi/dist/bin.js task --full --select <条目 ID>` 给出的原文（通过标准）逐条核对本次改动，先判断发现是否在声明支持范围内，再给 blocking 或 follow-up 分级。只有真实入口可达、范围内且影响正确性、数据或安全的问题阻断。范围外、远端边界和人为异常归 follow-up，不要为了找到问题而构造人为异常状态；在支持范围内核对输入与漏改的调用方；在声明的支持范围内找出同类情形一并处理；范围外的情形记为后续，不在本次改动中处理。启发式实现（按命令文本、路径模式推断）先在规格中写明支持范围和范围外的保守处理，只在支持范围内补反例。能自己发现的问题先修掉并重跑第 2 步，再派发，避免反复返工。
4. 简报中的评审批次派发动作按组执行。每组一个全新上下文的子代理，提示词保留 `SUMI_REVIEW_REQUEST=<批次绝对路径>` 标记。Claude 用固定的 `sumi-review` 子代理类型；若当前会话尚未加载该类型，使用普通子代理继续，重启会话后可启用轻量接线。只读请求文件，按需扩读源码，不必读取 AGENTS.md 与规则全文。按批次逐份评审，每个维度分别判断并写入各自的结果文件，再逐个运行给出的 `node ./node_modules/@fantasticit/sumi/dist/bin.js submit` 命令。剩余待提交数归零后重跑第 2 步一次。显示“等待提交 <票据>”时等待原代理完成；确认原代理丢失后，按简报中的接手请求路径沿用原票继续，不自动重新签票或重复派发。独立复核注明目标厂商、模型与策略时，必须在启动子代理前按该要求选模型。相同 HEAD、源码快照、测试计划和配置下，`core/test-affected` 会复用已通过的测试批次；这些条件变化或批次未通过时才重跑对应批次。评审不通过时，按修复清单修改代码后重跑；改动只落在清单列出的问题位置（上下 3 行内）时，下一轮只复评问题所在的条目，其余条目与其他准则沿用上轮结论。一轮没有阻断时直接通过，`should` 只进 PR 报告，不需要为它修改。开发线轮数跨准则取最大值；达到 `review.maxRounds`（默认 3）的硬性上限且仍有阻断时，停止签票和派发，检查通过但明确标记“评审未收敛”，保留全部未决阻断及 ask-human。所有开发者均可直接 `git push`，不依赖 gh；未决阻断会在 PR 上交给人，有 gh 时也可草稿推送。此类运行不写成功门禁缓存；门禁复用工作区运行时仍列出阻断，不重跑检查，PR 报告结论显示“⚠️ 评审未收敛”，不显示评审通过。后续事项在简报与 PR 报告中列出。达到上限后停下自动修复并报告卡点，由人决定后续处理，不再自动循环。
   子代理必须从派发动作写明的项目目录启动：提交命令用相对路径，宿主 hook 按线程目录加载，起在主工作区而运行在 worktree（或相反）时会提交到另一个仓库或收不到 hook 事件。Claude Code 与 Cursor 派发前确认子代理的工作目录，Codex 从该目录开新线程，事后 `cd` 或 `workdir` 参数都不算。
   同一次运行有多个待评审维度时按批次分组合并派发，同组一个代理。各准则结论独立。漏检审查（omission）不能与首轮评审同一代理，独立复核同样另派不同上下文。
5. 第 2 步通过后运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js gate --preflight`。预检按门禁基准与配置的流程、档位列出缺失评审及工作区命令，按提示补齐并重跑预检，通过后再 `git push`。预检退出 0 且 `uncertain: true` 表示无法在推送前判断，直接 `git push`，由推送时的完整门禁核验。变基只带来 Sumi 补丁升级时，先跑预检：提示“可直接推送：沿用门禁运行 …”时无需重跑第 2 步，直接 `git push`。门禁提示在工作区运行某条 `node ./node_modules/@fantasticit/sumi/dist/bin.js run …`（带 `--base <基准>` 或 `--all`）时，原样运行并完成待处理项，再推送同一提交。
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

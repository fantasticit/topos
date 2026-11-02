# 设计：验证回执、真机证据与报告门禁

## 1. 回执为什么按 tree、放在用户缓存目录

Sumi 的 `gate`（pre-push）与 `pr-report` 都在头提交的**独立检出**（`tmpdir` 下）重跑 `check` 流程
（`plugins-governance/dist/checkout.js` 的 `runGateFlow`）。那里没有工作区的 `.sumi/runs`，也不能再跑一遍
几十分钟的测试；两边唯一共享的坐标是 `HOME`，唯一共享的内容标识是 `git rev-parse HEAD^{tree}`。

- 按 **tree** 而不是 commit：改写提交信息、rebase 到同一内容，回执仍有效；改任何文件，回执失效。
  这正是「测试对象就是待推内容」应有的粒度（用例「提交信息改写后仍有效」「内容变了回执失效」）。
- 工作树不干净时**拒写**：未提交改动让测试对象与 HEAD 的 tree 不是同一份内容。
- 路径：`os.homedir()/.cache/topos/test-receipts/<treeSha>.json`，测试用 `TOPOS_TEST_RECEIPTS_DIR` 覆盖。

回执形状：`{ version: 1, tree, head, base, plans, finishedAt }`。`plans` 是 `affected-tests.mjs` 产出的
测试计划原样（`script` / `packages` / `tests`）。

## 2. `verify` 的输出必须只由回执决定

`review/validation` 对 `core/exec` 步骤取 `output.log` 的 sha256 作为 `executionDigest`
（`validation-receipt.js` 的 `stepValidation`），它进评审请求键（`review.js` 的 `requestKey`）与覆盖
复用判定（`validationCovered`）。工作区一次 `run check` 与门禁检出里一次 `run check` 的 `output.log`
只要差一个字节，工作区已接受的评审在门禁里就不能复用，推送被判 pending。所以 `verify` 不打印运行
目录、当前时间、`SUMI_BASE`，只打印回执原文加一行结论（`renderReceipt`，有用例钉住确定性）。

同理，`core/exec` 只把输出**最后一行**（120 字）摘进步骤摘要与流程简报，所以没有回执时的提示把
`pnpm verify:affected` 放在最后一行。

## 3. 空计划的回执

诊断 §3 写「`plans` 非空」。实现时发现这会让**纯文档 / 纯 control 改动**永远过不了 runtime 档：
它们的受影响测试计划本来就是空的，而 `sumi gate` 以 `gate.tier: runtime` 跑 `check`，validation
blocked 会直接拦下推送。本仓最近三笔 main 提交都是纯文档。

裁决：`write` 如实记录 `plans: []`；`verify` 对空计划**照样通过**，但结论行写明「0 个测试计划
（本次改动未触及工作区门禁，没有可运行的受影响测试）」，评审者能从 validation 表里看到。回执仍必须
由 `affected-tests.mjs` 的真实计算产出（`write` 校验 `plans` 形状，`verify` 校验 `tree` / `head` /
`finishedAt`），一个手写的空回执只能骗过 `plans` 这一项，骗不过 tree 归属。

## 4. 推送门禁与 `verify:affected` 共用一个入口

`tools/verify-affected.mjs` 的 `runAffectedWithReceipt(input, repoRoot, remote, { dir, runTests, force })`：

1. 同一 tree 已有合法回执 → stderr 一行说明，跳过测试（`--force` 重跑）。
2. 否则跑 `runAffectedTestsForPush`（与 pre-push 完全同一套选择与执行），全部通过后写回执，
   `base` 取 `baseForUpdate` 的结果。
3. 测试抛错 → 不写回执（有用例）。

`verify:affected` 把当前 HEAD 伪装成一条「新分支」的 pre-push 输入
（`refs/heads/<branch> <head> refs/heads/<branch> 0000…`），于是基线就是与 `origin/main` 的
merge-base——这就是「以 `origin/main` 为基线」的精确含义。

**回执在生产路径上只能由 `pnpm verify:affected` 产出。** `.husky/pre-push` 先跑 `sumi gate`（runtime 档含
`tests/affected-receipt`），没有回执时推送在 `tools/pre-push.mjs` 之前就被拦下，pre-push 里的「测试通过后写回执」
分支走不到；它保留下来只是为了让两条路径共用同一个入口、同一套跳过逻辑（有回执就不重跑）。`verify` 的失败提示
因此只指向 `pnpm verify:affected`，不再说「推送一次也可以」。

另一条口子：若将来 gate 的顺序变化使 pre-push 先跑测试，它的基线可能是远端分支的旧 SHA（增量更小），写出的回执
同样会被 `verify` 接受。回执只声称「这棵 tree 在某个基线下的受影响测试通过了」，`base` 字段如实记着是哪个。

## 5. 流程接线

```
tests/affected-receipt (core/exec: node tools/affected-tests-receipt.mjs verify)  when tier >= runtime
review/validation      (suites: [{ id: affected-tests, step: tests/affected-receipt, required: true }])
review/ux              validationStep: review/validation
review/behavior        validationStep: review/validation
review/omission        validationStep: review/validation   ← sumi update 自动补的：须与 behavior 一致
review/device-acceptance  mode: human-confirmed, validationStep: review/validation
```

`control/checks/review-scope.mjs` 对这几处做逐字断言（步骤块、`mode: human-confirmed`、准则不含
放行条款、准则引用规则正文）。`sumi update` 会把数组改写成 `[ a, b ]`（Prettier 不接受），
`update --check` 不在乎格式，所以 `prettier --write` 回来即可。

## 6. 真机证据的路径表（唯一正文在 `ux-design-workflow.md`）

| 路径                                         | 算界面 |
| -------------------------------------------- | ------ |
| `packages/topos-app/src/**`                  | 是     |
| `packages/topos-ui/src/**`                   | 是     |
| `packages/topos-plugin-*/src/**/*.css`       | 是     |
| `packages/topos-plugin-*/src/**/*.tsx`       | 是     |
| `packages/topos-plugin-*/src/**/surface*/**` | 是     |
| 其余（含 `test/`、`README.md`、纯逻辑）      | 否     |

`tools/check-pr-report.mjs` 的 `touchesInterface` 与准则 A1 的问题文本用同一张表。

## 7. PR 报告门禁

`pull_request`（opened / synchronize / reopened / labeled / unlabeled）与 `issue_comment`（created / edited /
deleted）都触发。`issue_comment` 触发的运行挂在默认分支上，它的 job 不会成为 PR head 的检查——而
报告评论正是推送**之后**才出现。所以脚本把结论作为**提交状态**（context `pr-report-gate`）贴到 PR head，
工作流权限因此含 `statuses: write`（其余只读）。必需检查的 context 填 `pr-report-gate`。

判定顺序：例外（标签 + 「例外理由：」评论）→ 最新报告评论 → head 绑定 → 报告开头固定位置的通过结论 →
界面改动的附件（只认 `github.com/user-attachments/`，即 `--attach` 上传的产物；`![](...)` 与 `<video>` 不算，否则评审理由里一个指向仓内初稿的图片链接就能冒充真机附件）。每一步失败都打印缺什么、
下一步跑什么命令。

2026-11-01 补充：报告开头的提示引用块形如 `> [!TIP]` 后接 `> **结论：✅ 通过**`。
这不是 Sumi 0.12 新引入的格式：PR #345 于 2026-10-29 发布的评论已采用该格式，其绑定提交
`aec4fc78` 的锁文件将 `@fantasticit/sumi` 固定为 0.10.3；本仓升级至 0.12.0 的提交日期是
2026-11-01。门禁只在报告头、head 标记和标题之后的正式结论位置接受提示框或列表行格式，
以兼容已发布的报告。正文中的通过字样、后续重复的报告头或结论行后的附加文字均不能代替正式结论。
报告标记、head 标记与 GitHub 上传附件的形状未变。

**本仓是私有仓且在 GitHub Free**：`gh api repos/fantasticit/topos/branches/main/protection` 返回 403
「Upgrade to GitHub Pro or make this repository public」。工作流照常运行、状态照常显示在 PR 上，但
要让它**阻止合并**，用户得先把仓库转公开或升级计划，再执行 `tasks.md` 里的命令。

## 8. 提速：机检先于评审，纯文档提交沿用回执（2026-10-28 追加）

用户反馈「提一个 PR 随随便便几个小时」。复盘（本 change 的两条分支各跑了 4–5 轮评审）：慢在验证链，不在写代码。
两处是本 change 自己能收、改动最小的：

1. **机检先于评审。** 8 个 `review/rubric` 步骤的条件改为 `tier >= runtime and step:review/validation == pass`
   （Sumi 内核 `flow.js` 的 `step:<id> == <state>` 条件）。机检没过时评审判 not-applicable、不派代理，总结论由
   validation 的 blocked 决定，不会误判通过。此前一条红测试要先烧掉八个评审代理、每轮十几分钟才暴露；本次复盘里
   「空 describe 让套件退出码 1」「夹具引用不存在的 CSS」都是被 LLM 评审抓到的，它们本该由回执里的测试当场拦下。
   `review-scope.mjs` 断言每个评审步骤都挂着这个前提。
2. **纯文档提交沿用回执。** `verify` 找不到当前 tree 的回执时，取一张「它的 tree 与当前 HEAD 只差文档」的回执沿用，
   判据与推送前评审门禁同一个 `codeChangedIn`（`openspec/` 与 `control/rules/` 下的文档插图、根说明文件），
   **并且被改的文档没有被任何测试引用**（有用例直接读规则正文、根 README 与 change 里的品牌图，见 tasks 5b.3），
   `--no-renames` 让「代码改名成文档」两边都出现。只差文档意味着代码逐字节相同，回执的证明力原样成立，所以不要求
   祖先关系（变异检验证明祖先检查没有区分力，已删）。沿用时输出写明来源提交与改过的文档数。`verify:affected` 与
   pre-push 共用同一个 `verifyReceipt`，于是改一行 tasks.md 不再触发一次全仓回归。

没做、留给后续的（见 tasks「已知口子」）：最小 CI、worktree 间共享构建产物、受影响测试按用例而非整包选择。

## 9. 不做的

- 不把真机截图的内容交给机器判（截图是不是原生窗口、亮暗窄窗齐不齐）：这是 `review/device-acceptance`
  评审者的事，human-confirmed 让用户最后看一眼。
- 不在 Sumi 之外再造一套评审状态。

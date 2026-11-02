# 任务

诊断在 `diagnosis.md`（已完成，根因六条），设计在 `design.md`。本 change 不涉及产品界面，没有 UX 初稿。

## 1. 准则与流程

- [x] 1.1 `control/rubrics/device-acceptance.yaml` A1 重写：删掉「不能仅因尚无新 head 报告而判失败」等放行条款；
      界面路径表 + 真机证据条件（亮暗各一、窄窗一张、构建短 SHA、tasks.md 与 PR 引用）；夹具一律不算；
      缺任一项 fail；不触及界面要按路径表写明。规则正文引用 `control/rules/ux-design-workflow.md`「真机证据」
- [x] 1.2 `control/flows/check.flow.yaml`：`review/device-acceptance` 改 `mode: human-confirmed`
- [x] 1.3 `control/checks/review-scope.mjs`：ux / behavior 步骤的逐字匹配改为带 `validationStep`；新增四处接线断言
      （exec 步骤 argv、validation suites、device-acceptance 的 `mode: human-confirmed` 与 `validationStep`）与两处准则
      文本断言（不含放行条款、引用规则正文）。实测：`sumi update` 把 argv 改写成 `[ node, … ]` 时本检查立即红，
      `prettier --write` 回来即绿（`update --check` 不在乎格式，`drift: []`）

## 2. 验证回执接线

- [x] 2.1 `tools/affected-tests-receipt.mjs`（+ `.d.mts`、`affected-tests-receipt.test.ts` 11 条）：
      `receiptsDirOf` / `writeReceiptForHead`（脏工作树拒写）/ `verifyReceipt`（按 `HEAD^{tree}`）/ `renderReceipt`
      （输出只由回执决定）/ `runReceiptCommand`（`verify` | `write`，`write` 从 stdin 读 `{plans, base}`）
- [x] 2.2 `tools/verify-affected.mjs`（+ `.d.mts`、`verify-affected.test.ts` 6 条）：`runAffectedWithReceipt`
      （同 tree 有回执 → stderr 一行说明并跳过；`--force` 重跑；测试抛错不写回执）、`pushInputForHead`
      （HEAD 伪装成相对 `origin/main` 的新分支输入；缺 `origin/main` 明确要求 fetch）
- [x] 2.3 根 `package.json` 加 `verify:affected`；`tools/pre-push.mjs` 改调 `runAffectedWithReceipt`；
      `tools/package.json` 的 `test` 列表登记三份新用例
- [x] 2.4 `check.flow.yaml` 在 `tier >= runtime` 加 `tests/affected-receipt`（`core/exec`）与 `review/validation`
      （`suites: [{ id: affected-tests, step: tests/affected-receipt, required: true }]`）；`review/ux`、`review/behavior`、
      `review/device-acceptance` 绑 `validationStep: review/validation`；`sumi update` 另给 `review/omission` 补了同一
      `validationStep`（须与 `auditOf` 目标一致，保留）
- [x] 2.5 **裁决：空计划的回执通过**（design §3）。诊断写「plans 非空」，但纯文档 / 纯 control 改动的计划本来就是空的，
      而 `sumi gate` 以 runtime 档跑 `check`，严格非空会把所有纯文档推送拦死。`verify` 对空计划通过并在结论行写明
      「0 个测试计划（本次改动未触及工作区门禁）」
- [x] 2.6 `run check --tier runtime` 前后两次（2026-10-27）：
  - 无回执：`FAIL`——`tests/affected-receipt` 退出码 1，`review/validation` 「1 项必需关键验证没有通过：affected-tests」，
    九个评审 pending；`verify` 最后一行「请在工作区运行 pnpm verify:affected…」进了步骤摘要
  - 有回执：见 §6 推送前记录
- [x] 2.8 **`pnpm verify:affected` 首次全仓运行抓到两处回归**（`tools/affected-tests.test.ts` 两条红）：
      ① 零更新输入时 `runAffectedWithReceipt` 提前返回，吞掉了原路径的「跳过测试」输出——改为仍走 `runTests`；
      ② 驱动 `pre-push.mjs` 的夹具把夹具仓的回执写进了用户缓存（`~/.cache/topos/test-receipts/`），夹具 tree 确定，
      下一次运行被判「已有回执」直接跳过（期望 7 个文件得到 0）——两处调用都把 `TOPOS_TEST_RECEIPTS_DIR` 指到临时目录，
      误写的那份回执已删除。①补了用例（`verify-affected.test.ts`「没有待推更新时沿用原路径且不写回执」）；②**没有补守护用例**，只给两条既有用例加了 `TOPOS_TEST_RECEIPTS_DIR` 重定向，删掉重定向用例仍全绿（见「已知口子」）
- [x] 2.7 变异检验（逐字节还原，记录如下）：
  - M1 `receiptProblem` 不比对 tree → 红 1 · M2 不拒绝脏工作树 → 红 1 · M3 `verify` 子命令不接线 → 红 1
  - M4 同 tree 不跳过 → 红 1 · M5 通过后不写回执 → 红 2
  - M6 插件 `.css/.tsx` 不算界面 → 红 1 · M7 例外不看标签 → 红 1 · M8 报告不比对 head → 红 1 · M9 界面改动不要求附件 → 红 1

## 3. GitHub 必需状态检查

- [x] 3.1 `tools/check-pr-report.mjs`（+ `.d.mts`、`check-pr-report.test.ts` 15 条）：纯函数 `touchesInterface` /
      `latestReport` / `reportHeadOf` / `reportPassed` / `hasAttachment` / `exceptionOf` / `evaluatePrReport` / `prNumberOfEvent`，
      I/O `collectPrInput` / `postStatus`（REST，`GITHUB_TOKEN`）。失败时打印缺什么与下一步命令
- [x] 3.2 `.github/workflows/pr-report-gate.yml`：`pull_request`（opened / synchronize / reopened / labeled / unlabeled）+ `issue_comment`（created / edited / deleted）；权限 `contents/pull-requests/issues: read` + `statuses: write`
      （`issue_comment` 的运行挂在默认分支上，只有提交状态能绑到 PR head，design §7）；context `pr-report-gate`
- [x] 3.3 没有调用任何修改仓库设置的 API（分支保护由用户执行，见「需要用户执行」）

## 4. 规则与模板

- [x] 4.1 `control/rules/ux-design-workflow.md` 新增「真机证据」（唯一正文）；执行边界段写明两道机器门禁的范围
- [x] 4.2 `control/rules/git-workflow.md` 新增「合并前置条件：pr-report 与真机附件」（例外必须 `gate-exception` 标签 +
      「例外理由：」评论；UX 判 FAIL 不得例外；`approve` 不得由 AI 代做）；「push / PR 后」一行改写
- [x] 4.3 `.github/pull_request_template.md` 加「真机验收」段与两项检查清单
- [x] 4.4 `AGENTS.md`（`CLAUDE.md` 是它的符号链接）「已知欠账」第一条改为如实描述；`coding-standards.md` §1.7 同步

## 5. 文档

- [x] 5.1 `proposal.md` / `design.md` / `tasks.md`
- [x] 5.2 `sumi-findings.md`：六条必覆盖项 + 本次撞到的四条（`output.log` 确定性、摘要只取最后一行、`sumi update`
      改写格式且不说明、`gate` 待确认时把 `approve` 命令切掉）。每条附源码位置，`gate --help` 与缺省 delta 档已实测复现

## 5b. 提速（2026-10-28 追加，design §8）

- [x] 5b.1 回执沿用：`tools/affected-tests-receipt.mjs` 的 `verifyReceipt` 在当前 tree 无回执时沿用「只差文档」的那张，
      输出写明来源；`.d.mts` 补 `InheritedReceipt`。新增 5 条用例（文档提交沿用、碰代码失效、代码改名成文档失效、不要求祖先但代码不同即失效、回执提交取不到时跳过），既有「内容变了回执失效」的夹具从根 `a.txt`
      改为 `b.ts`（根 `.txt` 本就属于说明文件）。变异检验：去掉 `codeChangedIn` 判据 → 4 红；去掉 `--no-renames` → 1 红；
      初版的「必须是祖先」检查删掉后用例全绿，证明它没有区分力，已删除；均逐字节还原
- [x] 5b.2 机检先于评审：`check.flow.yaml` 8 个评审步骤加 `step:review/validation == pass`；`review-scope.mjs` 断言每个
      评审步骤都挂这个前提，并同步两处逐字断言。变异检验：去掉 `review/domain` 的前提 → `review-scope.mjs` 点名报错；还原。
      实跑：无回执时 `run check --tier runtime` 直接 FAIL 在 `tests/affected-receipt`，没有任何评审被派发

- [x] 5b.3 评审抓到沿用前提不成立：有用例直接读文档（`check-pr-report.test.ts` 读 `ux-design-workflow.md`、skill 用例读根
      `README.md`、app 用例校验 `topos-xiaoda-brand-pet` 的图片哈希），只改它们时沿用回执会放过必红的用例。补判据
      `docReadByTests`：被改文档的引用标识（openspec/changes 下取 change 目录名，其余取文件名）在任何测试文件或
      `control/checks` 里出现过就不沿用，宁可多拦。新增 1 条用例覆盖规则正文、change 资产与未被引用的 tasks.md 三种情形。
      变异检验：去掉该判据 → 1 红；标识改为只取文件名 → 1 红；均还原。沿用时 `verify:affected` 的日志写明沿用来源

## 6. 推送前记录

- [ ] 6.1 `pnpm -r --filter '!topos-desktop' --filter '!@topos/app' run build` 与 `node packages/topos-desktop/scripts/prepare-bundle.mjs`
- [ ] 6.2 `pnpm verify:affected` 拿回执（根 `package.json` 变了 → 全工作区回归）
- [ ] 6.3 `run check --tier runtime`（有回执）→ 派全新上下文子代理逐步骤评审并 `submit`；`review/device-acceptance`
      通过后进入待人工确认
- [ ] 6.4 独立 reviewer 审整个 diff → 处理 → `node tools/guard-push-review.mjs --record` → push → PR → `pr-report`

## 7. 报告提示框结论格式兼容（2026-11-01）

- [x] 7.1 对照 PR #345、#371、#374 的真实评论：提示框结论至少在 PR #345（2026-10-29）已出现，其绑定提交 `aec4fc78` 的锁文件使用 Sumi 0.10.3；升级 0.12.0 的提交 `4b519a9b3` 日期为 2026-11-01。报告仍以原报告标记和 head 标记开头，附件仍使用 `github.com/user-attachments/`。PR #374 全文保存为 `tools/fixtures/pr-report-374.txt`。
- [x] 7.2 先用真实全文加界面附件路径写回归用例：原实现 16 条中 1 条失败，门禁报「结论不是通过」；核对 `reportHeadOf` 与 `hasAttachment` 均识别成功。
- [x] 7.3 正式结论只从报告开头的固定位置匹配；接受提示框和列表行格式，拒绝失败、警告以及正文后续引用的通过结论。当时相关用例 18 条通过。
- [x] 7.4 手工变异：把 `reportPassed` 改成正文含有 `✅ 通过` 即放行后，18 条中 2 条变红（失败/警告结论、正文引用通过）；已从备份逐字节还原，`cmp` 与 `shasum` 均一致。
- [x] 7.5 补三个结论边界反例，分别实际注入变异并运行 `pnpm --filter @topos/tools exec vitest run --root .. tools/check-pr-report.test.ts`：在原判定上叠加全文匹配旧版 `- 结论：✅ 通过` → 21 条中 1 红；给正则添加 `m` 标志 → 21 条中 1 红；移除结论行尾界定 → 21 条中 1 红。每次均从备份还原，`cmp` 一致，SHA-1 均为 `344bba0325feb8b4fde98af86581e2586dedf473`。

## 需要用户执行

0. 分支保护里必需检查填的是**提交状态** context `pr-report-gate`，不是工作流 job（job 名已改为 `pr-report-gate (run)`，
   同名会让失败的 check run 永久挡住后补的成功状态）。

1. **确认 `review/device-acceptance` 的评审结果**（human-confirmed，AI 不代做）：
   `node ./node_modules/@fantasticit/sumi/dist/bin.js approve <id>`，id 见最近一次 `run check --tier runtime` 简报里的 `[ask-human]` 行。
2. **把 `pr-report-gate` 设为 `main` 的必需状态检查**。先看现状：

   ```bash
   gh api repos/fantasticit/topos/branches/main/protection
   ```

   2026-10-27 实测返回 403「Upgrade to GitHub Pro or make this repository public to enable this feature」——
   私有仓在 GitHub Free 上没有分支保护，工作流会运行、状态会显示在 PR 上，但**拦不住合并**。
   转公开或升级后执行（已有保护规则时用 PATCH 只改状态检查，避免 PUT 覆盖其它设置）：

   ```bash
   # 已有保护规则：
   gh api -X PATCH repos/fantasticit/topos/branches/main/protection/required_status_checks \
     -H "Accept: application/vnd.github+json" \
     -F strict=false -f 'contexts[]=pr-report-gate'
   # 尚无保护规则：
   gh api -X PUT repos/fantasticit/topos/branches/main/protection \
     -H "Accept: application/vnd.github+json" --input - <<'JSON'
   {"required_status_checks":{"strict":false,"contexts":["pr-report-gate"]},
    "enforce_admins":false,"required_pull_request_reviews":null,"restrictions":null}
   JSON
   ```

   `required_status_checks.contexts` 填的就是提交状态的 context：`pr-report-gate`
   （`tools/check-pr-report.mjs` 的 `STATUS_CONTEXT`；工作流 job 的 `name` 也是它）。

3. **建例外标签**（一次性）：`gh label create gate-exception --color B60205 --description "人工例外推送或合并：须有以「例外理由：」开头的评论"`。

## 已知口子

- 驱动 `pre-push.mjs` 的用例若不重定向 `TOPOS_TEST_RECEIPTS_DIR`，会把夹具回执写进用户缓存；目前靠两处手工重定向，
  没有用例能区分「忘了重定向」（tasks 2.8②）。
- `docReadByTests` 是字面搜索：测试若用 `path.join('control', 'rules', name)` 拼路径、`readdirSync` 遍历目录、或经测试
  目录外的辅助模块读文档，就绕得过去。2026-10-29 全仓核对没有这样读规则或 change 文档的测试（遍历 `control/rules`
  的只有每次 check 单独跑的 `rule-corpus.mjs`），属于以后的口子。
- `docReadByTests` 只认 `git grep` 退出码 0；grep 本身出错（如坏 rev 退出 128）会被当成「没有测试读」而沿用，与「宁可
  多拦」相反；`docReferenceToken` 已导出但 `.d.mts` 未声明。均为 Minor，下一次改回执代码时一并修。

- 提速只收了本 change 能收的两处（design §8）。仍未做：最小 CI（main 可以带红用例合入，本次 #335 即是）、
  worktree 间共享 `dist` 与 gate 独立检出复用依赖、受影响测试按用例而非整包选择、改根 `package.json` 即全仓回归。

- 诊断 §2.5（`run check` 缺省 delta 档仍给 pass）**未修**：本仓可改 `tiers` 顺序，但 pre-commit 的生成段不传档位，
  改了就卡住每次提交；留给 Sumi（findings §4）。
- 回执不记录运行模式：Windows 的 `native-windows` 模式（只类型检查 + 行为用例）写出的回执与 full 形状相同，
  `verify` 不分辨；`@topos/plugin-node-api` 的 `test` 带 `--passWithNoTests`，0 用例也算通过（存量）。
- 例外评论不看作者：任何能评论的人写「例外理由：」都算，真正的闸门只有 `gate-exception` 标签的权限；
  「UX 判 FAIL 不得例外」是规则条款，机器不查。`pull_request` 事件的工作流与脚本取自 PR 分支，PR 自己能改
  `tools/check-pr-report.mjs`（私有仓可接受）。
- pre-push 里「测试通过后写回执」在当前钩子顺序下不可达（gate 在前），见 design §4。

- 回执只证明本机跑过；CI 不跑测试（`AGENTS.md`「已知欠账」）。
- pre-push 以远端分支旧 SHA 为基线时写的回执增量更小，`verify` 同样接受；`base` 字段如实记录。
- `pr-report-gate` 核对的是报告评论**有没有**附件，不核对附件内容是否满足亮暗窄窗；内容由 `review/device-acceptance`
  评审者与 `approve` 的人把关。
- fork 工作流下 `GITHUB_TOKEN` 对 fork PR 只读，`statuses: write` 不生效；本仓按直接 Clone 工作流用。

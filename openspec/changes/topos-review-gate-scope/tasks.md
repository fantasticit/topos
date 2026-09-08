# 任务：推送门禁的判据与三条规则的执行点

## 门禁（`tools/guard-push-review.mjs`）

- [x] Red → Green：判据从 SHA 相等改成「代码树变没变」，纯函数 `isNonCodePath` / `codeChangedIn` / `codeChangedFromDiff` / `reviewStillValid` / `diffArgsFor` / `isRecordedSha` / `releaseNoticeOf` 各自可测
- [x] Wire：脚本侧接上这些函数，放行时打说明、判定不了时阻断
- [x] 端到端实测四档（见「验证」）

## 规则

- [x] `rules/llm-as-judge.md`：§4 新增「范围」与「对账」两个维度并排在正确性之前，各带实测教训
- [x] `rules/git-workflow.md`：固化 reviewer 必查清单的顺序；两处门禁描述跟上新判据
- [x] `rules/llm-as-dev.md`：新增 §3.5「改文件要么报错，要么自验」
- [x] `rules/ux-design-workflow.md`：初稿与实现分属两个提交
- [x] `openspec/changes/topos-plugin-automation/handoff.md` 里那句过期的「它检查的是 HEAD 的 sha」已改正

## 第一轮独立 review 的处理

- [x] **越界项**：「建议级发现不必当轮处理」不在用户批准的四条里，已移出（D4）
- [x] **Major**：`openspec/` 整目录前缀豁免过宽（61 个非文档文件，含验收脚本），已收窄成「前缀 + 文档扩展名」
- [x] **Major**：IO 层零覆盖，6 个变异存活。已把 `codeChangedFromDiff` / `isRecordedSha` / `releaseNoticeOf` / `diffArgsFor` 抽成纯函数并补用例，7 处变异现已全部被杀死
- [x] **Major**：`handoff.md` 的过期描述、脚本注释里把 `rebase` 当成「判定不了」的错误例子，均已改正
- [x] Minor：放行话术区分「没有变化」与「只改了文档」；`markerSha` 加 40 位十六进制校验；两点语法与方向抽成 `diffArgsFor` 并锁住；`git-workflow.md` 改为正面列举豁免集；「对账」写进 `llm-as-judge.md` §4；`ux-design-workflow.md` 补空行
- [x] Minor：「加了又删」的口子登记进脚本注释与 D3

## 验证

- [x] `tools/` 五份用例 5 files / 177 tests 全绿（`guard-push-review` 由 7 条增至 24 条）
- [x] `npx eslint tools/ --max-warnings=0`、`npx prettier --check` 改动文件：干净
- [x] **变异检验七处，全部被杀死**：判定不了改成放行 → 红 1；退回整目录豁免 → 红 2；去掉 SHA 校验 → 红 1；放行话术不分两种 → 红 1；根豁免扩到 `json`/`yaml` → 红 1；两点改三点 → 红 1；diff 方向反转 → 红 1
- [x] **端到端实测**（`echo '{"tool_input":{"command":"git push"}}' | node tools/guard-push-review.mjs`）：标记精确匹配 → 0 无输出；纯文档提交 → 0 且留声；改一行代码 → 2 阻断；标记非法 → 2 阻断

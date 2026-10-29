# 提案：让真机验收与测试证据真正拦得住

## 为什么

`diagnosis.md` 对 PR #297–#334 的复盘给出的数字：38 个 PR 里 0 份 `pr-report` 带真机附件，54 份
`device-acceptance` 通过结论里 50 份理由明写「真机未验、推迟到合入后」，4 个 PR 明写「Sumi 判 FAIL，
用户人工例外推送」。六个环节各有一个口子，叠起来的结果是：评审由模型自填、准则自己放行、推送后
没人补报告、测试数字来自作者自述、`run check` 缺省档一个评审都不跑却报 pass、人工例外无留痕。

## 改什么（六条，与 diagnosis §3 一一对应）

1. **准则**：`control/rubrics/device-acceptance.yaml` A1 删掉「不能仅因尚无新 head 报告而判失败」
   一类放行条款；界面改动的 pass 条件改为 change `assets/` 里有桌面端原生窗口的真机截图或录屏
   （亮暗各一、窄窗一张、标注构建短 SHA、tasks.md 与 PR 引用），夹具一律不算。规则正文只有一份，
   在 `control/rules/ux-design-workflow.md`「真机证据」，准则与门禁都引用它。
2. **档位**：`review/device-acceptance` 改 `mode: human-confirmed`——通过也要用户 `sumi approve`。
3. **验证回执**：`tools/affected-tests-receipt.mjs`（按 HEAD 的 tree 写到 `~/.cache/topos/test-receipts/`），
   `pnpm verify:affected`（`tools/verify-affected.mjs`，以 `origin/main` 为基线跑同一套受影响测试并写回执），
   `tools/pre-push.mjs` 复用同一入口（同一 tree 有回执就跳过）。`check.flow.yaml` 在 runtime 档加
   `tests/affected-receipt`（`core/exec`）与 `review/validation`，`review/ux`、`review/behavior`、
   `review/device-acceptance` 绑定 `validationStep`。没有回执时 validation 阻断整条流程。
4. **GitHub 必需状态检查**：`.github/workflows/pr-report-gate.yml` + `tools/check-pr-report.mjs`：PR 当前
   head 必须有结论通过的报告评论，界面改动必须带附件；`gate-exception` 标签 + 「例外理由：」评论放行并
   留痕。**不改仓库设置**，命令写在 `tasks.md`「需要用户执行」。
5. **规则与模板**：PR 模板加「真机验收」段；`ux-design-workflow.md` 加真机证据正文；`git-workflow.md`
   写明例外留痕与合并前置条件；`AGENTS.md`「已知欠账」如实改写。
6. **给 Sumi 维护者的问题清单**：`sumi-findings.md`。

## 不改什么

- 不改 Sumi 本体；本仓只能用 `core/exec` 绕开「validation 回执只能来自同一 run」这条限制。
- 不替用户 `sumi approve`，不调任何改 GitHub 仓库设置的 API。
- 不改产品界面，本 change 没有 UX 初稿。

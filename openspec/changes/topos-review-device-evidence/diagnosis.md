# 诊断：评审为什么拦不住、检查报告为什么没有真机证据

本文是 2026-10-27 对 PR #297–#334 的复盘结论，供实现代理从零上下文读取。Sumi 版本
`@fantasticit/sumi@0.9.2`；评审插件源码在 `node_modules/.pnpm/@fantasticit+sumi@0.9.2/node_modules/@fantasticit/sumi/node_modules/@sumi/plugins-review/dist/`，
治理插件（含 `pr-report`）在同级 `plugins-governance/dist/`。

## 1. 数据

| 指标（PR #297–#334，共 38 个）                     | 值                               |
| -------------------------------------------------- | -------------------------------- |
| 有 `sumi pr-report` 评论                           | 15                               |
| 报告含 `device-acceptance` 步骤                    | 9（该准则 10-25 随 #321 才加入） |
| 报告带 `--attach` 附件（真机截图或录屏）           | 0                                |
| PR 描述里明写「桌面端未启动 / 实机验收留给合入后」 | 9                                |
| PR 描述里明写「Sumi 判 FAIL，用户人工例外推送」    | #320、#328、#329、#333           |

19 个 worktree 的 `.sumi/runs/*/review/*/review-result.json` 汇总：

| 准则              | pass                                             | fail                                         |
| ----------------- | ------------------------------------------------ | -------------------------------------------- |
| device-acceptance | 54（其中 50 份理由里明写真机未验、推迟到合入后） | 7（没有一份是最终结论，后续轮次都变成 pass） |
| ux                | 217                                              | 47                                           |
| behavior          | 206                                              | 64                                           |

## 2. 六个环节各自的口子

### 2.1 评审结论由模型自填，全部是 advisory 档

`review/rubric` 插件有两档：`advisory`（缺省）与 `human-confirmed`（`plugins/rubric.js` 第 39 行；
`human-confirmed` 分支在第 207 行起，`pass` 也要 `sumi approve`）。
`control/flows/check.flow.yaml` 的 9 个评审步骤没有一个配 `mode: human-confirmed`。
于是模型写一份 `review-result.json` 再 `sumi submit --ticket` 就算通过，没有任何人看过。

### 2.2 真机验收准则自己放行

`control/rubrics/device-acceptance.yaml` A1 的 pass 文本写着：

> 尚未推送的 PR 新 head 不可能已有该 head 的报告……也不能仅因尚无新 head 报告而判失败。

评审者据此把「Chromium 夹具通过」当作足够证据判 pass，把桌面实机推到「推送后 pr-report」。
`requireEvidence: true` 只要求 verdict 里有 `evidence` 字段，不校验证据种类。

### 2.3 「推送后 pr-report」没人做，做了也没有真机内容

`sumi pr-report <PR>`（`plugins-governance/dist/commands/pr-report.js`）：在头提交的独立检出重跑门禁流程，
把各步骤状态与**工作区已接受的评审结果**贴成一条 PR 评论；真机材料只能靠 `--attach <文件>` 手动附。
没有任何机制要求 UI 改动必须带附件；没有任何机制要求合并前必须有报告。38 个 PR 里 23 个没有报告，
反复修的那几个（#305、#308、#328、#329、#332、#333）一份都没有。

### 2.4 评审引用的测试数字没有回执

`review/validation` 插件（`plugins/validation.js`）读其它步骤的验证回执（`validation-receipt.js`：步骤证据目录非空，
或 `execution-scope.json` 里有 passed 的用例）并产出 `validation.json`；`review/rubric` 的 `validationStep` /
`optionalValidationStep` 配置指向它之后，评审者只能把本次 `state=pass` 的 ID 填进 `testEvidence`。
本仓 `check.flow.yaml` 既没有任何测试步骤，也没有 `review/validation` 步骤，于是每份判定都写「本次无验证回执，故未填 testEvidence」，
测试数字全部来自作者 tasks.md 的自述。

### 2.5 `run check` 缺省 delta 档，所有评审「不适用」仍报 pass

`control/config.yaml` 的 `gate.tier` 是 `runtime`，但 `node control/bin/sumi.cjs run check` 缺省 `delta`，
9 个评审步骤 `when: tier >= runtime` 全部 `not-applicable`，总结论 `pass`。
PR 描述里的「Sumi check 通过」多数指的是这种一个评审都没跑的 pass。

### 2.6 人工例外没有留痕机制

`tools/guard-push-review.mjs` 的 `ALLOW_UNREVIEWED_PUSH=1` 与用户本人绕过 husky 的推送都只在 PR 描述里靠作者自述；
GitHub 上没有标签、没有必需状态检查，`.github/workflows/` 只有发版流水线。

### 2.7 自动化证据与真实环境不是一回事

54 份浏览器用例里 48 份 Chromium、2 份 WebKit；macOS 桌面端是 Tauri 的 WKWebView。
用例是「夹具 iframe + 模拟宿主 DOM」，不是整 App。`control/rules/ux-design-workflow.md` 只要求初稿图与实现截图对照，
从未要求桌面端真机截图。

## 3. 修复方向（由实现代理落地）

1. `device-acceptance.yaml`：删掉放行条款；UI 改动的 pass 条件改为「change 的 assets 里有桌面端真机截图或录屏
   （macOS 或 Windows 原生窗口，亮暗各一、窄窗一张，文件名或 tasks.md 标注构建提交号），tasks.md 与 PR 引用它们」，
   浏览器夹具不算；没有即 fail。推送后 `pr-report` 必须 `--attach` 这些文件。
2. `check.flow.yaml`：`review/device-acceptance` 改 `mode: human-confirmed`。
3. 接上验证回执：新增一个 `core/exec` 步骤校验本机受影响测试的回执（由 `tools/pre-push.mjs` 的测试运行写出、
   或由新脚本 `pnpm verify:affected` 单独写出；回执按 HEAD 的 tree 哈希存在用户缓存目录，因为 gate 跑在独立检出里），
   `review/validation` 以它为 suite，`review/behavior`、`review/ux`、`review/device-acceptance` 配 `validationStep`。
   `tools/pre-push.mjs` 发现同一 tree 的回执时跳过重复运行。
4. GitHub 必需状态检查：新增 `.github/workflows/pr-report-gate.yml` + `tools/check-pr-report.mjs`（带用例）：
   PR 头提交必须有匹配 `<!-- sumi-pr-report-head:<sha> -->` 的报告评论、结论为通过；改动触及界面路径时报告评论必须含附件；
   `gate-exception` 标签 + 以「例外理由：」开头的评论可放行并在状态里注明。用 `gh api` 开 `main` 的 branch protection。
5. PR 模板加「真机验收」段；`ux-design-workflow.md`、`git-workflow.md` 写明真机证据要求与例外留痕规则。
6. 写 `sumi-findings.md`：Sumi 自身需要改的点，供维护者在 Sumi 仓修。

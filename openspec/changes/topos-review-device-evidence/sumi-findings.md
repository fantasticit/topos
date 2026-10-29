# 给 Sumi 维护者的问题清单（@fantasticit/sumi@0.10.3）

每条：现象 → 源码位置 → 为什么本仓配置解决不了 → 建议。源码路径相对
`node_modules/.pnpm/@fantasticit+sumi@0.10.3/node_modules/@fantasticit/sumi/node_modules/@sumi/`。

首轮在 0.9.2 上实测；2026-10-28 main 升到 0.10.3 后逐条复核，§1–§5、§7.4 仍原样存在，行号已更新为 0.10.3。

## 1. `review/rubric` 缺省 advisory；`submit` 对「全新上下文代理」零校验

- **现象**：流程里不写 `mode` 的评审步骤，模型自己写一份 `review-result.json`、`sumi submit --ticket`
  就算通过，没有任何人看过。本仓 9 个评审步骤此前全是这一档（diagnosis §2.1）。
- **位置**：`plugins-review/dist/plugins/rubric.js` 第 19 行（`human-confirmed` 分支在第 211 行）
  `const mode = ctx.config.mode === 'human-confirmed' ? 'human-confirmed' : 'advisory'`；
  `plugins-review/dist/commands/submit.js` 的 `consumeHostModelEvent` 包在 `try/catch` 里、失败只是
  `identity = null`，于是「同一上下文自评自审」只在 `priorReview`（漏检审查）那条路径上被拒
  （`recheckContext(original, identity) === 'same'`），首轮评审完全不查。
- **为什么本仓解决不了**：`mode` 可以逐步骤改成 `human-confirmed`，但那是把每一条评审都变成人工确认，
  成本不可接受；「提交者必须是不同于作者的代理上下文」这件事只有 Sumi 拿得到宿主模型事件。
- **建议**：缺省档改为需要独立上下文证明（`submit` 在无宿主模型事件时拒收，或至少在报告里把
  「宿主模型未记录」从 info 升为 warning 并进结论）；给 `mode` 加第三档 `independent`。

## 2. `requireEvidence` 只查字段存在，不查证据种类；准则没法声明「需要附件类证据」

- **现象**：`device-acceptance` 开了 `requireEvidence: true`，评审者填一句「Chromium 夹具通过」就满足。
- **位置**：`plugins-review/dist/review.js` `validateReviewResult`（第 580 行起，`requireEvidence` 的判定在第 606 行）：
  `request.requireEvidence && v.verdict === 'pass' && (typeof v.evidence !== 'string' || !v.evidence.trim())`。
  准则 YAML 的字段只有 `id / description / requireEvidence / areaDepth / items[].{id,question,pass,scope}`。
- **为什么本仓解决不了**：准则文本再严也只是提示词；校验层不认识「文件」「截图」这种证据类型。
- **建议**：准则条目加 `evidence: { kind: files, glob: 'openspec/changes/*/assets/*.{png,webp,mp4,mov}', min: 3 }`
  一类声明，`validateReviewResult` 校验 `verdict.evidenceFiles` 存在于工作树且匹配 glob。

## 3. `pr-report --attach` 不能被准则或流程设为必需；评审理由明写「真机未验」仍显示「✅ 通过」

- **现象**：38 个 PR 的报告 0 份带附件；报告表格里 `device-acceptance` 一行理由写着「真机未验」，
  结论列却是 ✅。
- **位置**：`plugins-governance/dist/commands/pr-report.js`：`attach` 只来自命令行
  （`parsePrReportArgs`），`compose()` 对步骤状态只映射 `STATE[...]`；`rubric.js` 的 `reportOf` 把
  verdict 的 `reason` 原样放进理由列，结论列只看 `verdict`。
- **为什么本仓解决不了**：本仓只能在 GitHub 侧另写一个门禁（`tools/check-pr-report.mjs`）核对评论有没有
  附件；Sumi 自己的报告不知道「这个 PR 该不该有附件」。
- **建议**：`gate.report.requireAttachments: [{ when: 'changed:business', paths: [...] }]` 一类配置，
  `pr-report` 在缺附件时拒绝发布；评审 verdict 增加 `deferred: true` 语义——理由里写「推迟」的结论不能是 pass。

## 4. `run check` 缺省 delta 档把全部评审判 not-applicable，却给 `pass` 总结论

- **现象**：`node ./node_modules/@fantasticit/sumi/dist/bin.js run check` 输出 `PASS check#… tier=delta`，9 个评审步骤一个没跑。
  本次实测复现（2026-10-27）。PR 描述里的「Sumi check 通过」多数指这种。
- **位置**：`kernel/dist/scope.js` `deriveTier`：`tier = requested ?? config.tiers[0]`；
  `config.yaml` 的 `gate.tier` 只被 `checkout.js` 的 `runGateFlow` 读（`args.push('--tier', gate.tier)`），
  `run` 命令不读它。`brief.js` 的 `aggregate` 把 `not-applicable` 当成不影响结论。
- **本仓能做到哪一步**：`tiers` 的顺序就是缺省，把 `tiers` 改成 `[runtime, full]` 即可让 `run check` 缺省 runtime。
  本仓**暂不改**：`.husky/pre-commit` 里由 `sumi update` 生成的那段也是裸的 `run check`，不传 `--tier`，改了缺省
  就会让每一次提交都卡在待评审；而那段是「请勿手改」的生成物。所以这条仍记为未修（见 tasks「已知口子」）。
- **为什么还是 Sumi 的问题**：hook 模板没有可配的档位；`brief.js` 的 `aggregate` 在必需步骤全部 not-applicable 时
  仍给 `pass`，让「一个评审都没跑」与「评审都过了」在总结论上无法区分。
- **建议**：`run` 缺省档位取 `gate.tier`（或新增 `run.tier`）；简报在有步骤因档位不适用时把结论标成
  `pass (partial)` 并列出被跳过的必需步骤。

## 5. `sumi gate --help` 打印 `GATE PASS` 而不是用法

- **现象**：`node ./node_modules/@fantasticit/sumi/dist/bin.js gate --help </dev/null` → stderr `GATE PASS`，退出码 0。本次实测复现。
- **位置**：`plugins-governance/dist/commands/gate.js` 没有调用 `guardCommandArgs`（`approve.js`、`submit.js`、
  `pr-report.js` 都调了）；`const remote = argv.filter((arg) => arg !== '--force')[0] ?? 'origin'` 把
  `--help` 当成 remote 名，stdin 为空 → 零个更新 → `ok = true`。
- **建议**：`guardCommandArgs(argv, { usage: '用法：sumi gate <remote> [url] [--force]', flags: ['force'] })`。

## 6. validation 回执只能来自同一 run 内的步骤；没有「引用外部回执」的口子

- **现象**：`review/validation` 的 suite 必须是**本次 run** 的某个步骤（`validation-receipt.js`
  `stepValidation(runDir, step)` 读 `<runDir>/<step>/result.json`）。门禁与 `pr-report` 在独立检出里重跑，
  工作区里跑过的测试在那里不存在；而几十分钟的测试不可能在每次 gate 里重跑。
- **位置**：`plugins-review/dist/validation-receipt.js` `stepValidation`；`plugins/validation.js` 只接受 `suites[].step`。
- **本仓的绕法**：`core/exec` 步骤 `tests/affected-receipt` 运行 `tools/affected-tests-receipt.mjs verify`，
  读用户缓存目录里按 tree 命名的回执并把回执 JSON 打到 stdout，`output.log` 的摘要进评审键。
- **建议**：`review/validation` 支持 `suites[].receipt: { path: '~/.cache/…/<tree>.json', schema }` 或
  `core/test-affected` 自己把 `execution-scope.json` 按 tree 缓存到用户目录并在独立检出里复用。

## 7. 本次接线中另外撞到的

### 7.1 `core/exec` 的 `output.log` 摘要进评审键，但文档没说输出必须确定性

- **位置**：`validation-receipt.js` 对 `core/exec` 取 `evidenceDigest(runDir, step, 'output.log')`；
  `review.js` `requestKey` 与 `validationCovered` 比较 `executionDigest`。
- **后果**：被包装的命令只要打印了时间戳、运行目录、`SUMI_BASE`，工作区评审在门禁检出里就不复用，
  推送被判 pending，而错误信息只说「需要按准则评审 N 个条目」，看不出是输出不确定造成的。
- **建议**：文档明示；或 `core/exec` 加 `with.digest: none|output|exit-code` 让项目选择什么进键。

### 7.2 `core/exec` 摘要只取输出最后一行 120 字

- **位置**：`plugins-core/dist/plugins/exec.js` `const last = output.trim().split(/\r?\n/).at(-1)`。
- **后果**：多行提示里「该跑什么命令」如果不在最后一行，简报与 PR 报告里就看不到。本仓把命令挪到
  最后一行才让提示可见。
- **建议**：`with.summaryPattern` 或取首尾各一行。

### 7.3 `sumi update` 改写流程 YAML 的格式，且不说改了什么

- **现象**：`sumi update` 把 `argv: [node, x]` 改写成 `argv: [ node, x ]`（Prettier 不接受，lint-staged 会再改回去），
  并给 `review/omission` 静默加上 `validationStep: review/validation`，终端只打印「已生成：control/flows/check.flow.yaml」。
  `update --check` 不在乎格式，所以 Prettier 改回去不算漂移——但第一次撞到的人分不清哪些是必须的。
- **位置**：`plugins-review/dist/upgrade-flow-plan.js` 第 91 行 `editor.setWith(step, 'validationStep', …)` 与
  第 439–449 行的 omission/behavior 一致性要求；YAML 序列化在 `@sumi/plugins-review` 的 flow editor。
- **建议**：输出逐项说明「给 review/omission 补 validationStep，原因：须与 auditOf 目标一致」；保留原文件的
  flow style 空白风格，或至少提供 `--dry-run` 打 diff。

### 7.4 `human-confirmed` 的 `approve` 走 TTY 短码，无法在非交互环境完成

- **位置**：`plugins-governance/dist/state.js` 的 `confirmOnTty`（`commands/approve.js` 引用）。
- **说明**：这是刻意设计（AI 不能替人确认），本仓遵守。但 `gate` 在 pre-push 里遇到待确认的评审时只给
  「请在工作区完成待处理项」一行，没有把 `sumi approve <id>` 的命令带出来（`gate.js` `runInCheckout` 的
  `brief.split('\nnext:')[0]` 把 next 整段切掉了）。建议把 `ask-human` 类的 next 保留。

### 7.5 评审结论按整份评审范围的内容摘要失效，纯文档修订也要整轮重评

- **现象**：2026-10-29 实测。门禁分支一笔只改 `openspec/changes/…/tasks.md` 的提交，测试回执已按本仓规则沿用（0 秒），
  `run check --tier runtime` 仍让 ux、plugin-boundary、clean-code、behavior 四个评审与 omission 重新待处理，每轮 5–15 分钟。
  两条分支在本 change 期间各跑了 6–7 轮评审，多数轮次的起因只是 tasks / design 的措辞与计数修订。
- **位置**：`plugins-review/dist/submission.js` 第 75 行 `digestOfBlobs(reviewed, blobs) !== request.contentDigest`；
  评审请求的 `contentDigest` 覆盖准则 `scope` 命中的全部文件（含 `openspec/`），`incrementalReview` 只缩小评审者要看的差异，
  不让旧结论在差异无关时直接生效。
- **为什么本仓解决不了**：准则的 `scope` 只能整条收窄，收窄后文档本身就不再被评审；没有「这些路径的变化不使已接受结论失效，
  但仍纳入下一次完整评审」的口子。本仓推送前评审守卫（`tools/guard-push-review.mjs` 的 `codeChangedIn`）已经按这个思路运行。
- **建议**：准则或流程级配置 `stableUnder: [glob…]`——差异只落在这些路径时沿用已接受结论并在报告里注明「沿用，差异仅文档」；
  或 `incrementalReview` 在差异文件与准则条目的 `areas` 无交集时自动沿用该条目结论。

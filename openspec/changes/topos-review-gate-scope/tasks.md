# 任务：推送门禁的判据与三条规则的执行点

## 门禁（`tools/guard-push-review.mjs`）

- [x] Red → Green：判据从 SHA 相等改成「代码树变没变」，纯函数 `isNonCodePath` / `codeChangedIn` / `codeChangedFromDiff` / `reviewStillValid` / `diffArgsFor` / `isRecordedSha` / `releaseNoticeOf` 各自可测
- [x] Wire：脚本侧接上这些函数，放行时打说明、判定不了时阻断
- [x] 端到端实测四档（见「验证」）

## 规则

- [x] `control/rules/llm-as-judge.md`：§4 新增「范围」与「对账」两个维度并排在正确性之前，各带实测教训
- [x] `control/rules/git-workflow.md`：固化 reviewer 必查清单的顺序；两处门禁描述跟上新判据
- [x] `control/rules/llm-as-dev.md`：新增 §3.5「改文件要么报错，要么自验」
- [x] `control/rules/ux-design-workflow.md`：初稿与实现分属两个提交
- [x] `openspec/changes/topos-plugin-automation/handoff.md` 里那句过期的「它检查的是 HEAD 的 sha」已改正

## 第一轮独立 review 的处理

- [x] **越界项**：「建议级发现不必当轮处理」不在用户批准的四条里，已移出（D4）
- [x] **Major**：`openspec/` 整目录前缀豁免过宽（61 个非文档文件，含验收脚本），已收窄成「前缀 + 文档扩展名」
- [x] **Major**：IO 层零覆盖，6 个变异存活。已把 `codeChangedFromDiff` / `isRecordedSha` / `releaseNoticeOf` / `diffArgsFor` 抽成纯函数并补用例，7 处变异现已全部被杀死
- [x] **Major**：`handoff.md` 的过期描述、脚本注释里把 `rebase` 当成「判定不了」的错误例子，均已改正
- [x] Minor：放行话术区分「没有变化」与「只改了文档」；`markerSha` 加 40 位十六进制校验；两点语法与方向抽成 `diffArgsFor` 并锁住；`git-workflow.md` 改为正面列举豁免集；「对账」写进 `llm-as-judge.md` §4；`ux-design-workflow.md` 补空行
- [x] Minor：「加了又删」的口子登记进脚本注释与 D3

## 第二轮独立 review 的处理

- [x] **Major**：`git diff --name-only` 默认开重命名检测，一次改名只打印目标路径——把一个 `.ts` 改名搬进 `control/rules/` 就只剩一行文档，门禁放行且源文件已被删掉推上远端（reviewer 实测复现）。`diffArgsFor` 加 `--no-renames`，纯函数与端到端各钉一条
- [x] **Major**：「放行必须留声」这条不变量在自动化里零覆盖（删掉那行 stderr，25 条全绿）。补一组**在临时仓库里真跑脚本**的端到端用例（样板取自 `affected-tests.test.ts`），钉住退出码与那行话
- [x] Minor：`notice` 的条件被简化也不红 —— 由新增的「标记正对着 HEAD：放行且不说话」一条杀掉
- [x] Minor：规则里「判定不了」补上第二档（标记不是合法 40 位 SHA）
- [x] Minor：`llm-as-judge.md` 里核不到的数字（「十一轮」「七轮」）改成仓库里可核实的表述——那是一份 `inclusion: always` 的规则，承重论断必须查得到
- [x] Minor：「一条命令推两次时说明只留最后一条」登记进 `design.md` 的已知口子

## 第三轮独立 review 的处理

- [x] **Major**：端到端用例没剥离 `GIT_DIR` / `GIT_WORK_TREE` / `GIT_INDEX_FILE`——而那正是它自称抄来的那条样板的全部要点。reviewer 实测：环境变量指着别的仓库时，这份用例会把身份、提交与 review 标记写进去，而报告 30/31 绿。已加 `withoutGitRepositoryEnvironment`，`design.md` 那句「样板取自…」也改成了实话
- [x] **Major**：「加了又删」不需要刻意为之（`git revert` 一个试错提交就是这个形状），而门禁在这一档还打出「没有任何文件变化」。marker 仍是 HEAD 祖先时改用 `git log --name-only --no-renames` 看历史，不是祖先（amend/rebase）时才退回树对比；三处变异各红 1～3 条
- [x] Minor：全局 `commit.gpgsign` / `core.hooksPath` 会让端到端用例整组红——已在临时仓库的每条 git 命令上按住这两个配置
- [x] Minor：脚本文件头第一句仍是旧判据定义（读到那里就停的人会拿错定义），已改
- [x] Minor：`tools/guard-push-review.{mjs,test.ts}` 此前不在 `TARGETED_TEST_ENTRIES` 里——改推送门禁本身，pre-push 一条用例都不跑。已登记
- [x] Minor：`llm-as-judge.md` 里那个「四个 review 小节」实际是六个（第二轮刚要求「承重论断必须查得到」，这一句自己没过关），已改对
- [x] Minor：「一条命令推两次」的措辞、必查清单里重复的「只钉顺序」
- [ ] **交用户裁定，未在本 change 处理**：门禁只问 `HEAD` 不看 refspec，`git push origin 另一条分支` / `git push --all` 会绕过它。**既有行为，老判据一样漏**，堵它属于扩范围

## 第四轮独立 review 的处理

- [x] **Major**：`git log --name-only` **默认不展开合并提交的文件列表**，于是只存在于合并提交里的改动（冲突解决时顺手 `git add -A` 带进来的那种）完全隐形——门禁放行并打出「代码树未变」。这是上一个提交引入 log 路径时**新开**的口子。改成 **log ∪ diff 取并集**：树对比兜住合并提交夹带，log 兜住「加了又删」，只用其中一条都留着口子。补一条合并提交的端到端用例
- [x] Minor：放行说明里的「N 个文件」在 log 路径下数的是「提交 × 文件」次数（同一份文件连改两个提交会说成 2 个）。并集去重，`mergedFileList` 单独可测
- [x] Minor：变异表两处红条数是第二轮的存量（引入 log 路径后改名那条端到端用例改走了另一分支），整表在当前 HEAD 上重跑
- [x] Minor：两个核不上的数字改对（**后来第八轮发现它们会随 main 漂移，已全部换成可复跑的命令、不写死数字**）
- [x] 建议：括号子 shell `(cd x && git push)` 连 `cd` 都解析不出来，比「决心绕过」更接近手滑，登记进已知口子一并交用户裁定

## 第五轮独立 review 的处理

- [x] **Minor（但改了实现）**：并集之后仍漏一档——「一个合并提交夹带、另一个合并提交又删掉」，两条路都看不见（树里净变化为零、log 不展开合并）。`logArgsFor` 加 `--cc`；随后发现 log 那条在它自己那一档已是超集（夹带的文件在每个父里都不存在，`--cc` 必然打印），于是把树对比那条从线性档撤掉——留着只是一条**杀不死的冗余变异**。`design.md` 里那句「只用其中一条都留着口子」的绝对化断言随之改掉
- [x] Minor：「并集不去重」此前只红 1 条，因为「N 个文件」这句审计记录在脚本层零覆盖。端到端那条加上 `expect(stderr).toContain('1 个文件')`，现在红 2 条
- [x] Minor：「末尾 9 条真跑脚本」实测 8 条；`proposal.md` 的 `Scope` 少列 `affected-test-targets.mjs` 与 `handoff.md` 两个实际改动的文件。均已改正
- [x] Minor：`design.md` 把 `cd 别处 && git push` 说成绕得开——**实测不绕**（解析器把前导 `cd` 转成 `-C`，读的是目标仓库自己的标记）。真正绕得开的是**括号子 shell** `(cd x && git push)`，已改正并单独登记
- [x] 建议采纳：`amend` / `rebase` 那一档挡不住「加了又删」，作为判据本身的边界登记进已知口子
- [ ] **不在本 change 处理**：`guard-git-branch.{mjs,test.ts}` 同样不在 `TARGETED_TEST_ENTRIES` 里（而本门禁 import 它的 `parseGitSubcommands`）。同形态、一行修法，但越出本 change 的 `Scope`——按「范围」纪律不顺手修，建议单开

## 第六轮独立 review 的处理

- [x] **Major（上一轮我自己引入的回归）**：撤掉树对比是错的。`--cc` 只打印「与所有父都不同」的文件，于是 `git merge -s ours` 把一个已审的修复整个换回旧版本时 log 一个字都不说——reviewer 实测：门禁 `exit 0` 并打出「代码树未变」。**并集恢复**，`--cc` 保留
- [x] **同时纠正我的论证方式**：当时撤掉它的依据是「只用 log」这个变异杀不死，而真正的原因是**缺一条 `-s ours` 的用例**。拿「变异杀不死」去论证「代码冗余」因果是反的；正确反应是把断言挪到有区分力的那一层。那条用例已补，现在两条腿各有各的变异钉着
- [x] Minor：「并集不去重」此前实测只红 1 条——撤掉树对比之后，e2e 里那份文档只被一个提交碰过，log 只打印一次，不去重照样是「1 个文件」。改成同一份文档跨两个提交各改一次，现在红 2 条
- [x] Minor：测试注释里「树对比兜住的正是这一半」与实现对不上（杀那条的是 `--cc`），已改
- [x] Minor：已知口子补记两条同族路径——`bash -c "git push"` 这类间接调用压根解析不出 push；`GIT_DIR=/别处 git push` 认得出是 push 但读的是当前仓库的标记。与括号子 shell 同属 `guard-git-branch.mjs` 的解析器，按「范围」纪律不在本 change 修

## 第七轮独立 review 的处理

- [x] **Major**：`--cc` 零行为覆盖——我以为「合并提交里夹带的代码」那条端到端用例守着它，实测去掉 `--cc` 只红一条 **argv 形状**断言，那条 e2e 照样绿（夹带的文件留在最终树里，杀它的是树对比）。补上 `--cc` 真正守的那一档：**夹带进来、下一个合并又删掉**（净变化为零，两条腿都瞎）。现在去掉 `--cc` 红 2 条，其中一条落在行为层
- [x] **同时改正两处假因果**：那条 e2e 的注释与本文件里「去掉 `--cc` → 红 1（合并夹带溜过去）」的括号解释，都把功劳记错了人
- [x] **Major（登记，不在本 change 修）**：`git push … | head -n 5` 里管道下游的 `-n` 被 `parseGitSubcommands` 读成 push 自己的选项，当成 `--dry-run` 放行——**同时也绕过 `main` 分支保护**，而 `| head -n 20` 是极自然的写法，比已登记的几条更像手滑。连同 `git status & git push` / `git log | git push`（一段只认第一个 git）一并登记进已知口子；修法（args 截到管道符）属于 `guard-git-branch.mjs` 的解析器，越出本 change 的 Scope
- [x] Minor：`changedFilesSince` 的 docblock 首段仍写着「新判据挡不住加了又删」——那是加 log 腿**之前**的实情，第三轮之后就不成立了。改正，并写明真实边界只剩 `amend` / `rebase` 那一档
- [x] Minor：`design.md` 里 `topos-push-refspec-gate` 写得像已存在的目录，实际那份工作在另一条分支上，措辞改正
- [x] Minor：变异表两个数字（`--no-renames` 红 5→实测因用例增加变化、`--cc` 红 1→2），整表在当前 HEAD 上重跑

## 第八轮独立 review 的处理

- [x] **Major（文档与实现相反）**：`design.md` 里「不带括号的 `cd 别处 && git push` 反而不绕」这句**只对静态可解析的绝对路径成立**。`cdTarget` 对相对路径 / `~` / 含 `$` 的路径一律返回 `null` → 不注入 `-C` → 本门禁读的是**钩子 cwd 那个仓库**的标记。实测 `cd ../B && git push` 放行，而 B 连标记文件都没有。**根因是同一个 `null` 在两道门禁里方向相反**：对分支门禁是保守（落回当前分支），对本门禁是放行。已改正并登记，同时记上「钩子 cwd ≠ Bash 会话 cwd」这个更根本的形态
- [x] **这个判断反复了两轮**：第五轮从「绕得开」纠正成「不绕」（把写得比事实严改成了比事实松），第八轮又纠回来。两次都记在 `design.md` 里
- [x] Minor：变异表「去掉 `--no-renames` → 红 5」实测红 4（两处都去）/ 红 2（只去 diff 那处），改对
- [x] Minor：`openspec` 非文档文件数与包内 `.md` 数**会随 main 漂移**（第四轮「改对」之后 rebase 一过就重新说谎）。三处出现地（`design.md`、脚本 docblock、测试注释）全部换成可复跑的命令，不写死数字
- [x] Minor：refspec 那份 change 的措辞改成「不在本分支上」

## 验证

- [x] `tools/` 五份用例全绿（`guard-push-review` 由 7 条增至 **37** 条，其中末尾 10 条在临时仓库里真跑脚本）
- [x] `npx eslint tools/ --max-warnings=0`、`npx prettier --check` 改动文件：干净
- [x] **变异检验十处（在当前 HEAD 上整表重跑），全部被杀死**：只用 log（`-s ours` 溜过去）→ 红 1；只用 diff（加了又删溜过去）→ 红 2；去掉 `--cc`（夹带后又删掉溜过去）→ 红 2；并集不去重 → 红 2；去掉 `--no-renames` → 红 4（两处都去；只去 `diffArgsFor` 那处是红 2）；祖先判定反转 → 红 2；判定不了改成放行 → 红 2；删掉 stderr 留声 → 红 2；退回整目录豁免 → 红 2；去掉 SHA 校验 → 红 1
- [x] **端到端实测**（`echo '{"tool_input":{"command":"git push"}}' | node tools/guard-push-review.mjs`）：标记精确匹配 → 0 无输出；纯文档提交 → 0 且留声；改一行代码 → 2 阻断；标记非法 → 2 阻断

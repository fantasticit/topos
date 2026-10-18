# 任务

一个 worktree（`.worktrees/fix-prompt-copy-discipline`）、一条分支（`fix/prompt-copy-discipline`）。

## 1. 事实错误与矛盾

- [x] 1.1 `54-wiki.md` 首句改为「知识库位于工作区的 `wiki/` 目录（目录不存在即尚未建立）」
- [x] 1.2 流程 0 份不装：`workflowCatalog` 标志（`workflow/src/plugin.ts`），`60-workflow.md` 的
      `when` 改认它；用例 `workflow/test/run-contribution.test.ts`（0 份为假、1 份为真；声明在提示词
      贡献的 `flagNames` 上）、`plugin-acceptance/test/catalog/prompt-run-owner.test.ts`（真实激活路径）、
      `plugin-acceptance/test/cli/capability-wiring.test.ts`（命令行缺省 0 份不装、登记后装上）。
      变异：把 `count > 0` 改成 `true`，插件包与验收包各红 1 条
- [x] 1.2a 写模板的方括号标记规则拆成 `61-workflow-authoring.md`（挂 `plugin.topos_plugin_workflow`）；
      用例 `workflow/test/node/prompts.test.ts`「0 份流程时只装写模板那一节；插件不在场时两节都不装」，
      `capability-wiring.test.ts` 缺省断言 60 不在、61 在，关掉流程后两节都不在
- [x] 1.6 `50-work.md`：「回复中的文字表格不会被记录」与事实不符（回复本身记在会话日志里），改为
      「界面上的进度、依赖与分工只以工作项树为准，回复中的表格不会出现在其中」；`self` 一句改回纯劝阻
      （「是选项之一，选择前先判断……」），不带「否则交给其他执行者」——`work/src/tools.ts` 的
      `branchesOf` 里 `user` 恒在，那个条件恒真
- [x] 1.3 称呼段（`topos-host/src/user-prompt.ts`）改称「用户」；各节「他」指代用户处一并改掉
- [x] 1.4 删 `54-wiki.md` 的 `grep … | tail -5` 技巧
- [x] 1.5 删人格节「不为难对方」

## 2. 定时任务去重

- [x] 2.1 `58-automation.md` 压到一段（119 字符）
- [x] 2.2 节独有的信息补进 `automation_create`（`tools/schema.ts`、`tools/index.ts`）
- [x] 2.3 「不接受 cron」只留在 `trigger` 那一格；用例 `automation/test/prompts.test.ts` 钉住恰好一次。
      变异：往描述里加回一句，红 1 条
- [x] 2.4 原先对着节验的四件判据改对着 `automation_create` 的模型可见文字验

## 3. 文风改写

- [x] 3.1 core 八节、host 人格节、全部插件节按 proposal「一」改写
- [x] 3.2 运行时清单的前言与结语、缺席那一句（`agent-env.ts`）；缺失项标「未安装」
- [x] 3.3 逐节对照旧文自查（见 PR 说明里的「语义有风险的改写点」）
- [x] 3.3a 硬约束保留「不得」（`40-safety`、`68-team` 两处）；清单「未安装」写成事实陈述；
      `66-subagent`「专门技能」改「专长」
- [x] 3.4 `sidecar/prompts/05-persona.md` 核实为打包中间物（`.gitignore` 第 12–14 行），不手工同步

## 4. 门禁

- [x] 4.1 `tools/eslint-plugin-topos/prompt-copy-patterns.cjs`（词表、阈值、纯函数；`index.test.cjs` 钉判据）
- [x] 4.2 core / host / 验收包三份用例
- [x] 4.3 变异检验：把改写前的全部节放回，三份门禁共红 7 条；往 `10-loop`、`05-persona`、`50-work`
      与称呼段各塞一个口语词，三份各红 1 条并逐词报出；往 `20-tools` 加两处加粗，core 红 2 条。
      均已逐字节还原（`shasum` 对比）

- [x] 4.4 「的活」排除「的活动」「的活跃」一类；加粗计数前剥掉代码块与行内代码（`index.test.cjs`
      各补用例）。变异：删掉排除规则、不剥代码、只剥行内不剥代码块，`index.test.cjs` 各红一次
- [x] 4.5 验收包合计改取导出的目录常量，并纳入真写出来的称呼节。变异：从合计里去掉称呼节，红 1 条；
      往称呼段塞 8 处加粗，合计红 1 条
- [x] 4.6 `automation_create` / `automation_update` 的模型可见文字补口语词扫描。变异：往
      `automation_update` 的 `summon` 说明塞「拿不准」，红 1 条
- [x] 4.7 `plugin-skill/test/prompts.test.ts`「同形字符串……不加载」改为断言同一句里「按普通文本处理，
      不加载」：旧断言对整份正文 `toContain('不加载')`，被「未确定适用的技能前不加载正文」满足，删掉那句
      结论照样绿。变异：删掉「，不加载」，新断言红 1 条

## 5. 文档

- [x] 5.1 `topos-prompt-sections/cost.md` 整表重算

## 已知口子

- 门禁只看词与加粗计数，判不了「理由是否只写了一处」「是否正向陈述」——那几条仍靠评审。
- 工具描述（`description:` 与参数说明）不在文风门禁的扫描范围内：ESLint 的
  `no-internal-jargon-in-model-text` 只管内部词。要把口语词表接进那条规则，需要先清一遍全部工具描述。
- 合计加粗上限对 core 单独一组很紧（约 1,700 字符只允许 1 处）；core 将来真需要第二处精确格式时，
  要论证后调阈值，不许改判据。

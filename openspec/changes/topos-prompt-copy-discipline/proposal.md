# 提示词文风纪律

## Why

2026-10-17 对 main @ 3ccaff74e 的提示词审计（一次真实桌面会话的 `run.tools` / `system.prompt`
事件为基线：系统提示词 9,228 字符，工具定义 61 件 34,353 字符）给出四类问题，本 change 处理其中
**不涉及按需加载**的那几类：

1. **事实错误与自相矛盾。**
   - `54-wiki.md` 首句「工作区里有一份知识库」在没有 `wiki/` 时为假；节里那条
     `grep "^## \[" … | tail -5` 技巧删掉后行为不变。
   - `60-workflow.md` 在一份流程都没登记时照装，要求模型拆树前先调 `workflow_list`——每个多步
     任务都为此白跑一步，而登记数在 `workflow/src/plugin.ts` 的运行贡献里早已数出。
   - 称呼段（`topos-host/src/user-prompt.ts`）「称呼他」与「不要据此推测他的性别」自相矛盾；
     各节另有多处用「他」指代用户。
   - 人格节「不为难对方」没有可执行含义。
2. **定时任务节与工具说明逐条重复**：`58-automation.md` 与 `automation_create` 的描述、参数说明
   各说一遍 prompt 写给无人值守运行、workspaceId 必填且拿不准就问、enabled 不给即停用、回执里的
   后台服务状态要转告、不接受 cron（工具里还说了两遍）。
3. **文风。** 节正文共约 1 万字符：加粗 51 处（每 200 字一处），口语词二十余个（摊开、拍板、话头、
   交差、接着推、对上号、灌进、端到、凑时间、空转、多花钱、比没有更坏、非得、握着、干活、派活……）。
   提示词文风会被模型照搬到对用户的回复里，而 `control/rules/user-facing-copy.md` 禁止对用户说「派活」
   「干活」——`68-team.md` 里写着「有人在替你干活」。
4. **没有机检。** 上面这些都是人审发现的；改写之后没有任何一处能拦住它们回来。

## What（裁决）

### 一、改写原则

适用于全部提示词节（core、host 人格节、全部插件的 `prompts/*.md`）、称呼段、运行时清单的前言与结语：

- 小标题用名词（「结束条件」而不是「摊开不是交差，没做完不要把话头交回去」）；
- 规则写成陈述句；正向陈述优先于否定。**陈述式只用于劝阻类句子**：原文是「不得」的硬约束保留「不得」
  （`40-safety` 的越界一条、`68-team` 团长不得只指派给自己、不得不建成员工作项就自己完成）；
- 只写事实，不把事实改写成指令：运行时清单的「未安装」写成「在本机不存在，换名称或安装方式也不会
  出现」，不写成「不尝试替代命令名」（后者会误伤 `python3 -m pip` 这类正当用法）；
- 避开与插件概念撞词：子代理节写「专长」而不是「专门技能」；
- 加粗只留给格式必须精确的地方（产物节的「`name` 必须带扩展名」「只给 `name`、不给 `contents`」，
  称呼段里的名字本身）；
- 理由只写一句、只写一处；
- 用户统一称「用户」，不用「他」「对方」指代用户；
- **语义一条不丢**：每条运行时规则、出路、格式约束都保留，逐节对照旧文自查；frontmatter 的
  `id` / `order` / `when` 与 `{{变量}}` 不动（`60-workflow` 的 `when` 是唯一例外，见三）。

范本是 `52-memory.md` 与 `75-external-agent.md`（专业、只陈述事实）。`@topos/experts` 是第三方
素材，不在范围内；`packages/topos-desktop/src-tauri/sidecar/` 下的 `05-persona.md` 是
`scripts/build-sidecar.mjs` 现生成的打包中间物（`.gitignore` 第 12–14 行），不手工维护。

### 二、定时任务以工具说明为唯一出处

`automation_create` 的描述与参数说明是唯一出处；`58-automation.md` 只留一段触发条件（用户要求按时
自动运行时用 `automation_create` 建成任务，而不是只在回复中答应）。节里独有的信息逐条搬进工具：
三种触发形态各一例、`once` 过期日期一次都不运行、一周多天要建多条、`prompt` 运行在全新会话且缺省
只读权限下只能生成产物、什么算没有可报告的内容、写完自检、新建侧 `taskId` 重名不覆盖、建完告诉
用户的三件事。「不接受 cron」只留在 `trigger` 那一格。

### 三、流程 0 份不装

流程插件新增自有动态标志 `workflowCatalog`：经提示词贡献的 `flagNames` 声明，由运行贡献按本轮登记
数赋值（`count > 0`）。`60-workflow.md`（「先调 `workflow_list`」）的 `when` 改认这一枚。

写流程模板的方括号标记规则拆成独立一节 `61-workflow-authoring.md`，仍挂插件在场标志
`plugin.topos_plugin_workflow`：模型只能从这里得知这条规则，而它写第一份模板时工作区里恰好一份都没有。
0 份时只装写模板那一节。走的是既有机制——
`plugin-runtime/src/agent-contributions.ts` 只放行 owner 自己声明过的标志，`@topos/plugin-context`
的 `compaction` 是同一形态的先例。

### 四、文风门禁

- **唯一事实源**：`tools/eslint-plugin-topos/prompt-copy-patterns.cjs`，与
  `internal-jargon-patterns.cjs` 同一形态（md 不是 ESLint 的对象，由 vitest 经 `createRequire` 取）。
- **口语词表出处**：审计原表二十个词逐条搬入；补充本次改写一并清掉的同类说法（拿不准、盯着、收场、
  叫醒、跑起来、手艺、费劲、白跑、撞墙），以及 `control/rules/user-facing-copy.md` 术语表「不要写」一列的
  口语（跑活、搞定、挂了、崩了、拨一下）。
- **「的活」带排除规则**：紧随其后是「动 / 跃 / 力 / 泼 / 性 / 页 / 化」时不算（「的活动」「的活跃」是
  书面语）。
- **加粗计数前先剥掉代码块与行内代码**：代码里的 `**` 不是 markdown 加粗；加粗里套行内代码照算一处。
- **加粗上限**：单节每 1000 字符不超过 4 处（向上取整，再短的节也允许 1 处）；一组节合计每 1000
  字符不超过 1 处。改写后单节最高 3.4 处/千字符（产物节），全体合计 0.3 处/千字符。
- **落点**：core `test/composition/prompt-copy-discipline.test.ts`（核心节 + 运行时清单读法）；
  host `test/prompt-copy-discipline.test.ts`（人格节 + 真写到盘上的称呼节）；验收包
  `test/prompt/prompt-copy-discipline.test.ts`（按 manifest 枚举全部带 `toposPlugin` 的包、扫其
  `prompts/`，另并入核心与宿主算合计；核心与宿主的目录取 `BUILTIN_PROMPTS_DIR` 与宿主导出的
  `HOST_PROMPT_DIRS`，称呼节照宿主的 `writeUserPromptSection` 真写一份再扫——`@/` 在验收包指向宿主
  `src`，与 `assembly-matrix.test.ts` 同一出处）；定时任务插件 `test/prompts.test.ts` 另把
  `automation_create` / `automation_update` 的模型可见文字照同一张词表扫一遍（用法搬进工具说明之后，
  节那一侧的门禁管不到它们）。插件一侧放验收包而不是每包一份：那里已有「按 manifest 枚举
  插件、读其声明资产」的形态（`platform-plugin-neutral.test.ts`、`assembly-matrix.test.ts`），新插件
  进仓即被覆盖。

## Non-goals

- 按需加载 / 延迟加载、按状态装卸工具：另有并行 change 处理（审计「方案 C」）。
- 除 `60-workflow` 以外任何节的启用条件。
- 提示词缓存断点（`cache_control`）。
- 工具描述的通篇文风：本 change 只动定时任务工具里与节重复的那几格。

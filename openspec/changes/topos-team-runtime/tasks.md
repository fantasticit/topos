> 前置事实（细化时对照代码复核过）：
>
> - `TOPOS_TEAM` 是**进程级**环境变量（`host-capabilities.ts:18`），`capabilitiesOf` 在每次运行开始时读它（`run-driver.ts:67`）。
> - `role: 'member'` 全仓只在测试里出现，**没有生产执行体**。
> - `createJobManager` 同样零生产调用者——`job` assignee 也没有执行体。
> - `WorkItem.parallelChildren` 类型与判定都在（`work/gates.ts:33`），只是 `work_create` 的入参里没有它。
> - `test/team/parse.test.ts` 三条审计用例钉着「产出 `TeamConfig` 的入口只有解析文本一条」。本 change **保留它们**，序列化另开模块，理由见 `proposal.md`。
> - 桌面端 `+` 号选技能 / 专家走的是 `placeMention`（只写一段文本）。团队**不能**走这条：带不带团队是装配事实，不是给模型看的提示。

## 第一刀 · 入口

### 1. 文法与序列化

- [x] 1.1 Red：`serializeTeamConfig` 吐出的文本，`parseTeamConfig` 解得回来，逐字段相等（往返用例，覆盖 `[可写]` 成员、`skills` / `workflows` 缺省与非缺省）
- [x] 1.2 Red（改过）：**表达不出来的当场拒**——团章里的 `##`、成员名里的 `:`/`[]`、描述里的换行。原写法"往返之后一个字不差"是错的：`splitSections` 对未知 `##` 是报错，那种正文根本读不回来
- [x] 1.3 Red：`test/team/parse.test.ts` 那三条审计原样通过——`parse.ts` 的导出表一个都没变
- [x] 1.4 Green：抽 `team/grammar.ts`（前置元数据键名、章节标题、`[可写]` 记号），`team/parse.ts` 改用它但**导出表不变**；新增 `team/serialize.ts`

### 2. 团队写入口

- [x] 2.1 Red：`TeamSource` 多一个可选的 `save(name, text)`；没有实现它的来源（只读的那些）照常工作，`team_create` 在那种部署下如实报"这个来源不支持新建"
- [x] 2.2 Red：团队名过 `isSafePathSegment`——`../../` 一类当场拒，与 `load` 同一份判定，不另写
- [x] 2.3 Green：`node/team-source.ts` 实现 `save`（原子写，与 `DocStore` 同规矩）；改掉文件头那句"没有任何写入口"的说明，写清为什么现在有了

### 3. 会话级团队状态

- [x] 3.1 Red：会话上没有记过团队时，读到的是 `TOPOS_TEAM` 那个初始值；记过之后读到的是记下的那个
- [x] 3.2 Red（挪位）：不存在的团队当场拒——**判定留在 `capabilitiesOf`**（`TEAM_NOT_FOUND`，它手边就有工作区且本来就要 `assertTeamExpertsExist`）。`session-team.ts` 只管存取，不判存在性：判两遍必然漂移
- [x] 3.3 Red：清空（选"不带团队"）能落盘，且下次读回来是"没有团队"而不是退回环境变量
- [x] 3.4 Green：`topos-host` 的具名小文档 + `capabilitiesOf` 改读它

### 4. 控制面与桌面端入口

- [x] 4.1 Red：`team.select` 走通：选中 → 下一次运行的装配里真的有 `team`
- [x] 4.2 Red：`team.list` 已有，界面拿得到；**选中态看得见**（当前会话带着哪个团队）
- [x] 4.3 Red：`+` 号里的团队一档**不产生 mention**——断言编辑器内容一个字没变
- [x] 4.4 Green：`ComposerPlus` 加一档 + `AppComposer` 接 RPC + 当前团队的显示位

### 5. `team_start` / `team_create`

- [x] 5.1 Red：`team_start` 召集已存在的团队，返回值**明说从下一轮生效**——不说清的话模型会当场去用黑板然后失败
- [x] 5.2 Red：`team_start` 召集不存在的团队被拒，理由里列出可选项
- [x] 5.3 Red：`team_create` 落盘一份 `TEAM.md`，随后 `team_start` 召集得起来（两个工具接得上，这是往返的第二种形态）
- [x] 5.4 Red：`team_create` 引用了不存在的专家当场拒（复用 `assertTeamExpertsExist`，不另写判定）
- [x] 5.5 Red：**成员身份下这两个工具都不装**——一个成员改得了阵容，编排权就绕过去了
- [x] 5.6 Green：`tools/team-tools.ts` 加两个工具；装配点在 `composition/tools.ts`

### 6. `work_create` 暴露 `parallelChildren`

- [x] 6.1 Red：建一个标了 `parallelChildren` 的父项，其下两个子项能同时进 `in_progress`
- [x] 6.2 Red：不标时第二个被 `layer-busy` 拒，行为与今天逐字相同
- [x] 6.3 Green：`work-tools.ts` 加入参；**判定一个字不动**（`work/gates.ts` 是唯一判定处）

### 7. 提示词

- [x] 7.1 `prompts/35-team.md` 补：怎么召集、怎么组建、为什么从下一轮生效
- [x] 7.2 变异检验：把 `35-team.md` 里"从下一轮生效"那句删掉，确认有用例红（提示词内容进不了断言时，改为断言工具返回值里那句话）

## 第二刀 · 执行

### 8. assignee 执行体注册表

- [x] 8.1 Red：工作项进入 `in_progress` 时，按 `assignee.kind` 起对应执行体；`self` / `user` 不起任何东西
- [x] 8.2 Red：**没有注册执行体的 kind 不静默跳过**——如实留痕，否则一条指派给成员的项会安静地永远停在进行中
- [x] 8.3 Red：进程重启后，写着 `in_progress` 但持有者不是本实例的项被回收并留痕（复用 `orphanJobsOf` 的形状，不另写判定）
- [x] 8.4 Green：`work/executors.ts` + 组合根装配

### 9. 成员执行体

- [x] 9.1 Red：成员运行拿到的是**自己的会话日志**，父会话的历史里没有它的中间过程
- [x] 9.2 Red：成员的工具面按它的专家白名单裁；`writable` 缺省为假时文件效果模式是只读

  > **这个勾在 `topos-team-runtime` 落地时是假的，由 `topos-team-lifecycle` 补真。**
  > 当时对应的用例（`test/composition/member.test.ts`）断的是身份闸门挡掉的那五个
  > 工具（`subagent_*` / `team_start` / `team_create`），与专家白名单无关；
  > `memberAgentConfig` 既不设 `tools` 也不设 `expert`，于是 `agent.ts` 的
  > `expertScoped` 原样返回。实测形态：`{ expert: 'reviewer' }`（白名单只有
  > `Skill/Read/Glob/Grep`）、`writable` 缺省为假的成员拿到全套 17 个工具，
  > 含 `Write` / `Edit` / `Bash` / `artifact_publish`——相对团长只少三个 `subagent_*`。
  > 后半句（文件效果模式）当时是真的。
  > 现在两半都真：`memberAgentConfig` 照 `childAgentConfig` 的形状交
  > `inheritedTools` + `expert.toolNames`，判据落在**整张工具表**上
  > （`member.test.ts` 的「工具面按专家白名单裁」）。

- [x] 9.3 Red：成员身份下 `subagent_*` / `team_start` / `team_create` 一个都不在工具表里
- [x] 9.4 Red：成员会话标识能被 `isChildSessionId` 认出来——认不出的话它会以裸 UUID 混进用户的会话列表
- [x] 9.5 Green：`composition/member.ts`

### 10. 结论回流黑板

- [x] 10.1 Red：成员收尾时结论进黑板，`by` 是成员名、`topic` 是工作项标识
- [x] 10.2 Red：**结论不进父代理的收件箱**（审计用例：那条通道在成员这一侧没有调用点）
- [x] 10.3 Red：成员失败时黑板上也要有交代，不是一片空白
- [x] 10.4 Green

### 11. 协议增补

- [x] 11.1 Red：三个事件的次版本号抬一级；老端按未知类型经 `$unknown` 接住，不炸
- [x] 11.2 Red：成员的事件**不以父会话身份发** `message.delta`（与子代理同一条裁决，理由也同一条）
- [x] 11.3 Green：`protocol/events.ts` + `protocol/version.ts`

### 12. 后台作业接上

- [x] 12.1 Red：`assignee.kind === 'job'` 的项进入进行中时真的起一条命令，输出走 P4 溢出路径
- [x] 12.2 Red：叫停记 `cancelled` 而不是 `failed`（`job.ts` 已有的口径，这里只验它真的生效了）
- [x] 12.3 Green：把 `createJobManager` 接进注册表

### 13. 界面

- [x] 13.1 Red：TeamBoard 的名册区分「子代理」与「成员」两类，不混成一堆
- [x] 13.2 Red：成员行显示成员名与它的专家，不显示裸标识（与本轮修掉的那条同一个毛病）
- [x] 13.3 Green

## 已知口子

- ~~`topos-host` 的用例绑的是 `@topos/core` 的 `dist`，不是 `src`。~~ **已修**：`topos-host` 与 `topos-cli` 的 vitest 配置都把 `@topos/core`（含三个子入口）指到 core 的 `src`，并各补一条结构审计（别名要真的指向存在的源文件、子路径要排在裸包名前面）。复现与验证：在 core 的 `src` 改坏会话标识判据，配别名前 cli 891 条一条不红，配后红 73 条。原文： 另一路 agent 在做变异检验时发现的：它先在 core 的 `src` 上改坏一处，host 那 315 条用例**照绿**。也就是说 host 的整个测试面可以建立在一个过期的 core 构建上——而本轮"选不到团队"的两跳陈旧链正是同一个病根的另一个面。**没修**：改测试解析方式会牵动整个包的构建假设，值得单独立项。

- **成员会话标识必须逐字节转义，这是实测炸出来的。** 会话标识的字符集是封闭的（`[A-Za-z0-9][A-Za-z0-9._-]{0,127}`），而成员名与工作项标识都是人 / 模型给的——包自带的 `research-brief` 的成员就叫「调研 / 核查 / 撰稿 / 审阅」。直接拼进去的话**每一个中文名的团队一起进不来**，且失败发生在开日志那一刻，离"派了个活"很远。已改成逐字节转义（`-<两位十六进制>`，`-` 自己也转义以保持单射）。代价：中文名的日志目录不可读，"这条日志是谁的"改由 `member.started` 事件回答。
- **`memberAgentConfig` 里曾各补一句 `subagent: undefined` / `teamAdmin: undefined`，变异检验当场证伪。** 删掉之后一条用例都不红——因为两者的禁令**已经有唯一的判定处**（`composition/agent.ts` 的 `memberOf`、`composition/tools.ts` 的 `teamAdminTools`），都按身份判，而 `actor.role = 'member'` 一落两道闸同时生效。已删，理由写进注释：一条测不出区别的重复判定不是纵深防御，是第二处判定。
- ~~成员运行的收尾还没接上工作项。~~ **已补**（`work/settle.ts` + `topos-host/src/work-executors.ts`），端到端用例钉住"推进到进行中 → 成员跑完 → 那条项进终态、结论上了黑板"。原文： 成员跑完之后结论上了黑板、三帧也发了，但**那条工作项的状态没人改**——它仍然停在 `in_progress`。第二刀 §12（后台作业接上）与这一条是同一个缺口的两半：执行体的契约是"起"不是"跑完"，谁把结局写回树上还没定。**没做，明知。**

- **`tauri dev` 曾让宿主悄悄跑旧代码（已修）**：`beforeDevCommand` 只起界面的 vite dev server，从不构建 `@topos/core` / `@topos/host`，而宿主跑的是盘上那份 `dist`。于是改完 core/host 之后 `tauri dev` 一切正常——窗口起得来、界面是新的、按钮都在——只是新逻辑不在那儿，**且没有任何一处报错**。本 change 的第一刀就是这么被误判成"没生效"的：`+` 号里团队一档画出来了，点开只有「不带团队」。已让 `ensure-app-dev.mjs` 先构建那两个包再起前端，构建失败就不起前端（起了的话那行编译错误会被 vite 的输出顶掉）。

- **根目录 `pnpm test` 并行跑时 `@topos/app` 会红（已定位并处置）**：根因不是"抖"，是 **vitest 默认 `testTimeout` 5000ms 对这一档太紧**——这个包的用例大多渲染整个 `App` 并驱动真实用户事件（`userEvent.type` 逐字敲、每下重渲整树），单独跑最慢一条约 3 秒，而根目录是六包并行，同一条要跑 4.9 秒，就贴在 5 秒线上。超时那条还会连坐同 describe 的下一条。已把 `packages/topos-app/vitest.config.ts` 的 `testTimeout` 抬到 20 秒并写清理由，根目录连跑三次全绿。**治本是让这些用例别每条都拉起整个 `App`**，那是另一件事，没做。

- **原子写的变异杀不死，只能靠结构审计挡。** 单元测试里 `writeFile` 截断覆写与「临时文件 + fsync + rename」的可见结果完全相同——原子性只在崩溃与掉电时可观测。实测：把 `node/team-source.ts` 的写入换成 `writeFile`，团队来源那九条用例一条都不红。因此补了 `test/store/atomic-write-single-source.test.ts`，断言的是**结构**（落配置的写入点都走同一个 `writeFileAtomic`，没有第二份实现），不是行为。这条挡得住"有人另写一份"，挡不住"有人把 `atomic-write.ts` 本身改错"。
- **`node-team-source.test.ts` 的那条审计被换掉了**，从「只读，没有任何写入口」换成「写入口写的是文本」。理由见 `proposal.md`，但这确实是本 change **收窄了**一条既有审计的守备范围——不是删掉它。

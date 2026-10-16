# 审查发现清单（实现依据）

审查基线：`8f343d72`（2026-10-03）。**行号以基线为准，实现时按引文逐字定位；找不到原文
即视为已变、记入「跳过」。** 每条格式：`文件:行` · 类别 · 引文 · 问题 · 改法。类别：
A 泄漏开发上下文 / B 过去时 / C 假设措辞 / D 互相矛盾或与代码不符 / E 冗长。

**实现时一律遵守 design.md §1 的三条原则；本清单给的「改法」是建议，原则优先。**

## 0. 跨节矛盾与提示词节逐文件（审查者本人）

### 跨节矛盾

1. `topos-core/prompts/29-workspace.md` 对 `topos-plugin-artifact/prompts/62-artifacts.md:9`：
   origin/main 上 29 已删掉 `out/` 规则，只剩「若已安装的能力提供专用创建或交付工具，按那项
   能力的约定处理」。**本条已大体解决**；只需确认 62 开头那句与 29 现文不再打架。
2. `10-loop.md:18,22` 对 `68-team.md:63,65`：10 说该停的「只有三种」；68 说成员回来会叫醒你、
   没别的活就把派出的事说给用户听后停下。裁决见 design §1.2：10 节加第四种，用一份
   `when: teamLeader` 的小节文件承载（不改 10 节正文）。
3. `64-team-admin.md:9,23` 对 `68-team.md:11`：64 教何时组队与 `team_start`，68 禁止重新判断。
   两节在选了团队后同时装配（`teamPromptFlags`：`teamAdmin = admin !== undefined && !member`）。
   改法：`teamAdmin` 加 `team === undefined`，`teamToolExtension` 里管理面工具同一判据。
4. `64-team-admin.md:17`（`subagent_experts`）、`68-team.md:35,67`（`subagent_start`）：选了团队
   后子代理块不装（基线 `run-wiring.ts:470`；新代码里互斥条件位置待确认）。改法：这几句
   拆成独立小节文件 `when: plugin.topos_plugin_subagent`，或按团队/子代理互斥事实直接删。
5. `68-team.md:11` 对 `:53`：「第一批工具调用必须含 work_create、不要先搜索」对「派活之前
   `blackboard_read` 看一眼」。改法：第 53 行改为「派活前若黑板上可能已有结论，先读一次」
   并明确它不算「搜索」；或删第 11 行的「不要先搜索」半句。
6. `68-team.md:53` 对 `:59`：「成员能查的就只有黑板」对「带方括号的成员手上一件本项目的工具
   都没有」。改法：53 限定为「内置成员」。
7. `69-team-member.md:18`「不要自行写回黑板」对 `topos-plugin-team/src/tools.ts:141-142`
   `blackboard_write` 描述「这是你与别人交换信息的唯一通道…想让别人干活要向团长报告」。
   改法：按 `actor.role` 出两段描述（见 §3）。
8. `50-work.md:31`「`self` 不是缺省」对 `topos-plugin-work/src/tools.ts:118`「自己做，缺省」。
   代码里不填确实落 self。改法：md 改「不该不假思索就选它」。
9. `66-subagent.md:9-13`（任一条件即派）对 `topos-plugin-subagent/src/tools.ts:603-604`
   「输入输出比超过十比一才值得」。改法：工具描述删十比一。
10. `90-language.md:11`「优先于上一条」指代错（上一条是第三条，本意是第一条）。
11. `00-identity.md:10`、`10-loop.md:22`「结论不能只写在对话中 / 做完了＝已落到工作区或产物」
    对普通问答与 `41-mode.md:19`。改法：「交付物」必须落盘，「结论」可以在对话里。
12. `58-automation.md:20`「每周某几天、每月某几日」对 schema 单日（`schema.ts:71`）。
13. `58-automation.md:50` 建议「写进知识库、追加日志」对 `:52` 缺省只读。
14. `54-wiki.md:37` 标题「读，不要检索」对 `:39` 教 grep。
15. `51-approval.md:11`「稍后的裁决」「应答通道」：`approvalNeededFor` 产线零调用者，没有裁决
    通路。按代码事实重写整节。
16. `05-persona.md:10` 禁止向用户提内部结构，对 66/68/58 多处要求转述；主题工具确认文案
    自称「agent」（`topos-plugin-app-theme/src/tools.ts:182`、`typography.ts:228`）。

### 提示词节逐文件

- `00-identity.md`：:10「你看到的每一次输入都已被记录，重放时会原样出现」A，删。:12 日期段
  E，压到两句。
- `10-loop.md`：:10「步数有上限…」删（桌面缺省 3000 步，无信息量）。:14「你手上不止一双手」C
  （无子代理/团队时为假）→ 拆成 `when: plugin.topos_plugin_subagent` 小节或删。:18「上面那句…
  讲的是机制，不是许可」A/E，与 :20 合并。
- `20-tools.md`：:9「一次只推进一步」与并行鼓励有张力，改「改动拆成可独立验证的小步」。
  :12「先验证，再下结论」改「交付前用工具核对交付物」，并加「能力以工具表为准，不为确认
  能力而试调用工具」。:16,20 清单说明随 `{{runtimeInventory}}` 变量进出（`agent-env.ts:134-136`
  兜底值「本次装配没有拿到运行时清单」A 改「运行时清单不可用：要用哪个命令先探一次」）。
- `22-errors.md`：「失败预算」未定义，改「失败次数上限」并一句定义；「执行完整性不足」删。
- `29-workspace.md`：:16「用户要你看哪份文件，会把路径给你」C，保留为「用户给了路径就直接
  读」。
- `40-safety.md`：:9「覆盖既有内容」改「覆盖用户的既有文件」。
- `41-mode.md`：:11「这不是路径不对，也不是权限没配好」A 删；:15「先看你的工具表里有没有
  交付类的工具」C → 拆 `when: plugin.topos_plugin_artifact` / `when: !plugin.topos_plugin_artifact`
  两个小节；:17 分段交付段删（62 与工具描述已有）。
- `90-language.md`：:10 第三条压一句、理由删；:11 指代改。
- `05-persona.md`：:10「那是你的器官，不是你们之间的谈资」E 删；引号统一。
- `50-work.md`：:9-25 四段压两句：「未指派到具体执行者的项同层串行，要并行就挂到带
  `parallelChildren` 的父项下；指派到具体执行者的项按人串行、与层无关」。:31「见各自那一节」
  删。:35 待办/`pending` 统一。
- `51-approval.md`：整节重写：「需审批的项先置为 blocked（`awaiting-approval:<标识>`）并向用户
  说明；得到同意后改为 in_progress。」
- `52-memory.md`：无问题。
- `54-wiki.md`：:17「不读就写…没有任何东西会提醒你」、:23「没有任何机制拦着你」整段、:27
  「没有任何机制替你兜底」、:35「格式固定是有用处的…」、:39「这条路比任何封装好的检索都强…」
  A/E 删，只留规则；:15「`wiki_init` 建这三层」改「建 `SCHEMA.md` 与 `gen/`，`raw/` 由第一次
  `wiki_ingest` 建」；:37 标题改「查询：沿目录与互链读」。
- `56-skills.md`：基本合格。
- `58-automation.md`：:9-14 四件工具列表删；:16「这次会话结束之后你不再存在，没有任何东西会
  记得」E 压；:18 标题与 :36 cron 段压成一句「不接受 cron 表达式；表达不了的部分告诉用户」；
  :29 示例日期 `2026-09-04` 已过期 → `{{tomorrow}}` 或 `YYYY-MM-DD`；:33-34 硬换行；:44「模型最
  容易在这里写错，且错得不响」A；:38「跨夏令时…你不必自己换算」删；:52「更宽的档位不存在，
  因为…」理由删；:54「而失败发生在离用户最远的地方」删；:56「因为用户日后可能直接去改那份
  文件」A 删；:62「是这块能力最坏的失败方式」删。
- `60-workflow.md`：:9「多半已经有人把步骤…定好了」C → 用 `{{workflowRoster}}` 报数或改
  「有现成流程时照它走」；「更符合这里的规矩」删。
- `62-artifacts.md`：:11「不必再另找通道往外发一遍，也不要把「发给他」理解成…」A/E 删；:13
  「你唯一要判的是过程还是成果」后加「过程用 `artifact_draft`，成果用 `artifact_publish`」。
- `64-team-admin.md`：:21「这不是限制没做好，是这件事本来的边界」A 删；:22「从工具里悄悄
  换掉它…」理由删；:11,25 「写虚了等于没…」重复排比删一处；:17 团队名单靠 `team_start` 报错
  列出 → 改为渲染进节或给 `team_list`（记裁决）。
- `66-subagent.md`：:19「三个人朝错的方向跑…不是稳，是慢」E；:21「{{expertRoster}}——那是这次
  运行开始时登记的数量，不是上限」改「可派的专家：{{expertRoster}}，名单用 `subagent_experts`
  取」；:23「手上有组建专家的工具时」C → `when: teamAdmin` 小节；:27「这次部署可能要求用户逐次
  确认派发」C → 新标志 `subagentAsk`（插件自己声明）小节；:33「等待有对应的入口」改「调
  `subagent_wait`」。
- `68-team.md`：:11 与 :27 重复，合并；:31-35 名单格式说明三段 → 名单渲染自解释（每行末尾
  直接写「可写」「本机 Claude Code，工作目录 X」）；:59「本项目」A，「他花时间找一个不存在的
  东西，然后在结论里告诉你它不存在」E 删；:67「两条路都通向…只有一条把结论留在了团里」E。
  术语：团长（64）/ 主协调者（68）/ 主理人（69）统一一个。
- `69-team-member.md`：:9-11、:17-19 硬换行；与新 `blackboard_write` 描述一致。
- `70-context.md`：:11 第二段挪进 `blob_read` 截断附注（`spill-policy.ts:46` 附注加工具名）。
- `75-external-agent.md`：工具名加反引号；:13 硬换行。
- `memory-organizer.md`：无问题。

### 全局格式

- 「没有任何…/不会报错」在节里出现 10 次，「这不是 X，是 Y」7 份；规则留、叙事删。
- 工具名在 75 节不带反引号，其余节带；`“”` 与 `""` 混用（05、50）。

## 1. `@topos/core`（含内置专家）

1. `src/model/openai/request.ts:48` · D · `const ERROR_PREFIX = '[工具执行失败] ';` · 拼到所有失败
   前，包括正文写着「未执行 / 无法确认」的；与 22 节三分类冲突 · 改「[工具调用未成功] 」。
2. `src/loop/pipeline.ts:220` · D · 「大段正文用 Write 落成文件（一次写不完就分几次追加）」 ·
   Write 整份覆盖，无追加 · 删括号。同处 :218「多半是太长、撞上输出上限」C：`step.ts:123-127`
   拿得到 `stopReason === 'max_output_tokens'`，可写确定句。
3. `src/tools/fs-read.ts:148-149` 对 `:57-58` · D · 「那片目录写不得」对「其中只有少数几个是
   可写的」 · 改「scope=runtime 读运行时目录里开放的那几个（会话日志等）」。
4. `src/tools/search.ts:180,363` · D · 「文件名模式，如 `*.ts`」 · 实际按整条路径匹配，`*` 跨
   `/`，`**/*.ts` 漏根目录文件（子代理用 find 实测） · 改「路径模式，从查找根起整条匹配，`*`
   可跨目录：`*.ts` 是任意深度的 .ts，找某个文件名写 `*name.ts`，不要写 `**/`」。
5. `src/loop/pipeline.ts:430` · D · 「请针对当前目标重新审批」 · 该码 never-ran 即终止
   （`failure.ts:75`） · 改「本次调用未执行，运行到此终止」。
6. `src/session/language-reminder.ts:63-64` · D+A · 「回答与思考都用用户提问所使用的语言。上面
   那些命令…」 · 与 90 节「显式指定优先」冲突；首轮无「上面那些」 · 改「提醒：回答与思考沿用
   系统提示词「输出语言」一节定下的语言；命令、路径、代码与工具输出是哪门语言与此无关。」
7. `src/tools/bash.ts:163,220` · D · 「在受限沙箱内执行」 · 完全访问档不经沙箱（`:494-496`）；
   回执 `:653` 提「每次调用都是全新进程」而描述没说 · 改「执行一条 shell 命令，返回退出码与
   两路输出。每次调用是全新进程，cd 与变量不跨调用保留。」
8. `src/tools/fs-write.ts:53-54`、`fs-edit.ts:211`、`fs-scope.ts:31-33` · D+A · 「scope=runtime 则
   写运行时开放出来的那几个目录（如主题）」 · 只有桌面宿主开放可写根，命令行每次被拒
   （`guard.ts:715-722`）；「主题」是宿主概念 · 没有可写根时 `scope` 不进 schema；有时把实际根渲染
   进描述。
9. `src/tools/bash.ts:234` · D+C · 「grep / sed / awk / head / tail / which 在这台机器上不存在」 ·
   未探测的断言 · 改「不是 PowerShell 命令」。
10. `src/node/agent-env.ts:134-136` · D+A · 兜底「（本次装配没有拿到运行时清单…）」 · 与 20 节
    :16,20 前后矛盾；「本次装配」内部词 · 改「（运行时清单不可用：要用哪个命令，先探一次它是否
    存在。）」，并把 20 节 :16,20 两行挪进变量。
11. `src/tools/fs-edit.ts:160-161,174` · D · 「请照抄下面的候选片段」 · 候选可能为空（:169）；超
    40 行的候选末行是省略标记，照抄必不匹配（`match.ts:44,107-112`） · 改「请按其中一段修正
    oldText（带省略标记的片段先用 Read 读对应行号）」。
12. `src/tools/guard.ts:357-360` · D+A · 「这条路不穿沙箱，工具面就是它唯一的边界，换个写法绕
    不过去」 · 实现内幕；受限档 Bash `grep -r` 读得到工作区外 · 删，只留「路径 X 不在工作区 Y
    之内（沙箱模式 Z），已拒绝。要查工作区之外，请让用户把沙箱模式改为完全访问。」同病
    `:478`、`:740`。
13. `assets/experts/researcher.json:3` · D · 「没有联网检索」 · 有 Bash 且沙箱不限出网 · 改约束句
    「只用工作区文件与本机命令取材，不联网检索」。
14. `src/scope/runtime-access.ts:87-89,111-112,140-141,184-185` · A · 「它可写就等于模型改得动自己
    的系统提示词…」「拿到它就等于拿到控制面的全部权限…」 · 设计论证与攻击面说明经
    `guard.ts:263,441,738` 进工具结果；称读者为「模型」 · 每条只留一句后果：「这是运行时的提示词
    目录，不可写。」「这是后台服务的连接凭据，不可读。」
15. `src/scope/runtime-access.ts:163` · B+A · 「命令行的旧配置，`model.apiKey` 明文存在里面，至今
    仍被当作兜底来源读取。」 · 改「命令行配置，内含明文密钥。」同类 :159。
16. `src/tools/guard.ts:263-266` · A+E · 「…换成 Glob / Grep 也一样，这几条路共用同一份清单。…别让
    模型经手。」 · 改「这是凭证文件，任何沙箱模式下都读不到。需要其中的密钥请让用户自行配置。」
17. `src/security/approval-verdict.ts:62-63`、`approval-authorization.ts:82,145,283`、`loop/pipeline.ts:375`
    · A · 「这不是「用户拒绝」：调用方可以对二者采取不同策略。」「请检查安全存储后重试，或重新
    选择允许一次。」 · 写给 API 调用方 / 界面前的人，经 `pipeline.ts:381-386` 进工具结果 · 给模型
    的统一成「本次操作未执行：<原因>。重试无效，请告知用户<要做的事>。」；人看的另存字段。
18. `src/tools/guard.ts:778-781`、`src/exec/sandbox.ts:198-200` · A+E · 「partial 表示当前后端或内核
    ABI 只能管住…」「必须由部署方显式选择 danger-full-access 并跳过本接缝」 · 改「沙箱不可用
    （或执行完整性不足），命令未启动。这是部署配置问题，重试无效，请告知用户。」
19. `src/tools/bash.ts:219-246` · E+A · PowerShell 描述约 1000 字：「（这一条连 $PSDefaultParameterValues
    都改不掉）」「（管道链操作符是 PowerShell 7 才引入的）」「（…5.1 上连警告都没有，7.1 起才会发
    一条 warning）」 · 删三处括号；退出码压两句：「A; B 的退出码只看最后一条；要中断加
    -ErrorAction Stop，要带出外部程序退出码就在末尾加 exit $LASTEXITCODE。」编码压一句：「写文件
    用 [IO.File]::WriteAllText；不要用 > / >>（会写成 UTF-16LE）和 -Encoding ASCII。」
20. `src/tools/bash.ts:318,315` · A+C · 「只能比工具配置更短」「省略时取会话默认目录」 · 上限实为
    120000ms（`:73,708-711`）；Bash 相对路径以会话 cwd 为基准而 Read/Write 以工作区根 · 把值渲染
    进去：「墙钟上限，单位毫秒；缺省且最大 ${ceiling}」「省略时取 ${cwd}」。
21. `src/tools/search.ts:171-172,266-267,358` · A+E · 「其余两档一律拒」「三档都一样」 · 「档」是
    模型没见过的枚举；描述与参数各说一遍 · 工具描述里的 `OUTSIDE_NOTE` 删，参数留「工作区之外
    的根仅在完全访问模式下可查」；凭证那句改「任何沙箱模式下都不返回」。
22. `src/session/failure-guidance.ts:156,160-161,195-197,106` · C+E · 「若你此前主动把这条命令的墙钟
    上限调短过，可以放宽它——但只放宽得到工具允许的那个上限，越不过部署方封的顶」「用户此刻
    已经等了很久」「原样再跑一遍多半还是同样的结果」 · 删假想前情与「用户已经等了很久」；
    retryable 一档压成「超时不等于走不通，但原样重跑仍会超时。缩小范围或换更快的做法；确实
    需要更长时间就作为结论说出来，并估计要多久。」「超时预算」在 22 节无定义。
23. `src/security/ask.ts:267-272,170` · E+D轻 · 描述预先复述了结果里会给的规则；「这条通道现在给
    不出回答」对 timeout/blank 不成立（`:137-138`）；`multiline`（`:70`）无说明 · 描述后半删到
    「没拿到回答时，工具结果会给出原因与下一步规则。」；`:170` 改「不要为这件事再问一遍。」
24. `src/tools/bash.ts:283-288` · E · `expectNonZero` 五句话两句同义 · 改「为真时非零退出不记作
    工具失败（退出码与输出照常返回）。用于 linter、测试运行器、grep 这类以非零退出报告结果的
    命令；拿不准时不要传。」
25. `src/tools/guard.ts:74-93` · D轻+E · 「换一个写入类工具…结果完全一样」与下一句「交付类工具不
    受限」字面打架；170 字复述 41 节 · 改「本次运行是只读的，Write / Edit 与 shell 写入都会被拒，
    换路径或换写法无效。要交付自己的产出，用工具表里的交付类工具；要改既有文件，请让用户改为
    可写模式。」
26. `src/tools/fs-edit.ts:241-242,190` · E · 「凭记忆改写是错误的首要来源，这条约束把错误面积限制
    在一个片段之内。」「空串在任何文件里都能匹配无数次，那不是一次编辑」 · 删到事实+动作。
27. `src/tools/bash.ts:650-653,302-305` · E · 「它**活过本轮**，不随这一轮结束被收走。」正反各一遍；
    `**` 加粗对模型无用 · 回执压成「已在后台启动，id=bg_N，本轮结束后继续运行。读输出用
    BackgroundOutput，结束用 BackgroundKill。」
28. `assets/experts/reviewer.json:3`（结尾只有「只读。」，其它只读专家写「只读，不改动任何文件。」，
    `expert/types.ts:28-29` 要求那句必须在；「代改会掩盖问题所在…」理由删）、`chief-editor.json:3`
    （「研究员与撰稿人」与资产职业名「课题研究员」「报告撰写人」不一致）、`delivery-lead.json:3`
    （「把活按顺序分给合适的人」但白名单无分派工具——团队插件是否注入未核实，先核实再改）。
29. `src/store/spill.ts:16`「……[内容已截断，完整内容见 locator]」不写回读工具名；`plugin-work/src/job.ts:131-136`
    那条路只带预览 · 附注统一由 `blob_read` 一侧出（见 §5 context 条）。

## 2. `@topos/plugin-work`、`@topos/plugin-workflow`

1. `work/src/gates.ts:360` · D · 「…把它置为受阻并附 awaiting-approval 原因以登记这次审批，获准后再
   进入进行中」 · 没有「获准」步骤：`approvalMissing`（`:352-357`）只要是 blocked+awaiting-approval
   就放行；`approvalNeededFor`（`tree.ts:704`）零调用者 · 改「先把它置为 blocked
   （blockReason=awaiting-approval:<审批标识>），向用户说明并得到同意后，再改为 in_progress」。
2. `work/src/tool-input.ts:138-139` · D+A · 「blockReason 形如 awaiting-user:<标识>…自动恢复要靠它把
   "条件满足了"和"该恢复哪一项"对上号」 · 除 awaiting-dependency 外无自动恢复；kind 写错也是这句
   · 改「blockReason 写成 <种类>:<标识>，种类只有 awaiting-user / awaiting-dependency /
   awaiting-approval / awaiting-quota，标识不能为空。」
3. `work/src/tools.ts:118` · D · `{ name: 'self', description: '自己做，缺省' }` 对 50 节 · description
   改「由你自己做」，md 改措辞（不否认缺省）。
4. `work/src/gates.ts:105` · D · 「或把 ${entry.id} 改派给别人」 · `UPDATE_SCHEMA` 无 assignee ·
   改「等 ${busy.id} 收尾，或取消 ${entry.id} 后另建一项指派给别人」。
5. `work/src/tools.ts:181-187` · E · `dependsOn` 七行含实现细节 · 改「前置工作项的标识表：它们全部
   done 之后这一项才能开工（失败或取消的前置同样挡着，出路是对它调 work_waive）。前置必须已
   存在，作用域不能比本项窄。前置未完成时本项建出来即为 blocked，完成后自动回到 pending。」
6. `work/src/tools.ts:340-345` · E · 「别改成 assignee=self 绕过去——self 的意思是…那是把活揽回了自己
   手里…」 · 改「assignee=${name} 必须同时带 ${fields}（它们是平级入参）。照这个形状重发：
   ${example}。不要改成 assignee=self——那表示由你自己做。」
7. `work/src/tools.ts:172-173` · A · 「派子代理、起流程这类事情用它们各自的工具，不填这一格。」 ·
   静态句指向可能没装的块 · 删。
8. 拒绝正文里的操作名不是可调用形态 · D轻 · `gates.ts:290,320`、`terminal.ts:166,177,194`、
   `tree.ts:203`「…（终态项需先 reopen），或对它提交一次 waive required」 · 改「（终态项先用
   work_update 带 reopen=true 重开），或对它调 work_waive（constraint=required）」。
9. 错误正文里写给开发者的理由 · A · `work/src/tools.ts:290`、`tree.ts:604`「没有理由的豁免在日志里
   与一次手滑无法分辨」；`tools.ts:481-482`「一个被悄悄丢掉的前置会让这一项立刻开工…」；
   `depends.ts:133`「环上的每一项都在等另一项完成，谁都不会就绪」 · 破折号后删。
10. `work/src/view.ts:373`「工作项查询工具」可直接写 `work_query`。
11. `workflow/src/tools.ts:108-109`、`:143` · D · 「步骤上的标记…会落成**运行时强制的约束**——不是提醒，
    是拦得住的规则」 · 只有 [必经] 真拦；[专家:x] 无执行体；[需审批] 只登记；`:143` 不管有无标记
    都说 · 描述改「按一份流程建出一棵工作项子树。[必经] 的步骤未完成时后继不能开工；[需审批]
    的步骤要先登记审批；[并行] 允许该步的子项同时进行；[专家:x] 把该步指定给专家 x。」结果改
    「已按流程 ${name} 建出 N 个步骤，根项 #id。」
12. `workflow/src/parse.ts:218` · A · 「拼错一个字就会让一条硬约束凭空消失，因此这里不放过」 · 删。
13. `workflow/src/tools.ts:191-192`（与 `subagent/src/tools.ts:394-395` 同句）· A轻 · 「系统提示词里没有
    这份清单，而 name 必须逐字照抄。」 · 改「name 必须逐字照抄清单里的名字。」

## 3. `@topos/plugin-team`

1. `src/tools.ts:141-142` · D · `blackboard_write`「这是你与别人交换信息的唯一通道：成员之间不直接对话，
   想让别人干活要向团长报告」 · 同段发给团长与成员 · 按 `actor.role` 出两段：团长「把全团要共享的
   前提写上黑板，成员按主题读取。黑板不触发派发，派发用 work_create。」成员「补充一条需要全团
   看到的信息。你的最终结论由运行时写上黑板，不要用它重复提交。」
2. `src/runtime.ts:824-826`（新代码 :842 附近）· D · `teamAdmin` 与 `teamLeader` 可同时为真 ·
   `teamAdmin` 加 `team === undefined`；`teamToolExtension` 同判据；相关用例与 `assertProjectionStable`
   一并更新。
3. `src/member-failure.ts:52` · D · `NEXT_STEP = '这一项没有产出，请重新指派给该成员，或改交给其他成员。'`
   无条件拼在非完成结局后，summary 非空时自相矛盾；「重新指派」无工具路径 · summary 为空：「这一项
   没有产出；需要继续就新建一项指派给该成员或其他成员。」非空：「这一项未完成，以上是已有的部分
   结论；需要继续就新建一项。」
4. `src/admin-tools.ts:243-246` · D+E · 「…现在去派会撞一句「assignee 只能是 self / job / user」…」 ·
   引用的报错与实际不符；「下一轮生效」重复三遍 · 改「已召集团队 ${name}，下一轮生效。本轮没有
   黑板，work_create 也还不能指派成员；把本轮的事说完即可。」
5. `src/admin-tools.ts:95-96`、`parse.ts:518` · A+D · 「成员表里冒号前面那些是成员名，冒号后面才是
   专家名」 · 入参是对象数组无冒号 · 改「团长的专家名（不是成员名）。团长不在 members 里，是另外
   一位专家；没有合适的就先用 expert_create 建一个。」`parse.ts:518` 改「leader 与 members[].expert
   填的都是专家名，members[].name 才是成员名」。
6. `src/admin-tools.ts:356-357`、`:396-397` · D · 「建完它只是可选项，要用它得写进 team_create 的成员表或
   leader。」 对 66 节「先建一位再派」 · 改「建完即登记进专家清单：可写进 team_create 的成员表或
   leader，也可直接派给它。」（先核实同轮能否被 `subagent_start` 解析）。
7. `src/member.ts:887-889` · A · 「这次运行里没有本项目的任何协作工具（黑板、工作项、团队指令都不在
   你手上），不必去找。」 · 读者是外部命令行 agent · 改「**你的最终回复就是交回的结论**，它会以你的
   名字记录下来，不需要调用任何工具提交。份量大的产出写成文件，回复里写明路径。」
8. `src/member.ts:781-784`（及 `:869-875`）· E · 每条任务重复 69 节已说的话 · 改「[系统] 这是团队主理人
   经工作项正式派发给你的任务；完成后在最终回复中交回结论。」
9. `src/tools.ts:207-210`、`:57`、`:61` · E+A · `blackboard_read` 的已读说明三处各一遍；未读数是界面记账 ·
   描述「读黑板上的结论，可按 topic 筛。取某条工作项的结论时只给 topic，不要带 by / limit。」`by`
   「只看某个成员写的。」`limit`「只要最近这么多条。」
10. `src/admin-tools.ts:88-89` · A轻 · 「「## 团章」这行标题由配置自己写…二级的会与章节分隔撞车」 ·
    改「团章正文（目标与验收标准）。不要带「## 团章」标题；分小节用三级标题，二级标题会被拒。」
11. 错误正文里的理由 · A · `src/node/source.ts:113-114`「一个没被拦住的 ../ 在写这一侧是覆盖任意文件」；
    `parse.ts:84,245,313`；`serialize.ts:115-116` · 破折号后删。
12. `team_create` 不查重直接覆写（`admin-tools.ts:259-316`、`node/source.ts:109-121`），与 64 节「重名会被
    拒」不符 · 代码缺口，本轮不修；64 节那句改为只说专家。
13. 68 节 :59「前置结论…运行时会直接放进他收到的任务里」只对外部成员属实（`member.ts:845-876`）；内置
    成员收到的是「自己用 blackboard_read 去取」（`:801-822`） · md 按事实分写。

## 4. `@topos/plugin-subagent`

1. `src/tools.ts:603-604` · D · 「输入输出比超过十比一才值得」 · 改「起一个子代理去做一件用一段任务说明
   就能讲清的事。它看不到你的上下文，task 是它唯一的输入。」
2. `src/tools.ts:605` · C · 「派发可能需要用户当场确认」 · `options.ask` 建工具时已定 · 仅 ask 存在时追加
   「派发前用户会当场确认；他不同意时本次调用失败，按他给的理由改写 task，不要原样重发。」否则
   不出现。66 节 :27 同理，拆成 `when: subagentAsk` 小节（插件自己声明该标志）。
3. `src/tools.ts:310` · D · 「这不是重发，是重复派人——先等它回来，或者先把它中断掉」 · 无中断工具 ·
   改「它还在运行——先用 subagent_wait 等它回来」。
4. `src/runtime.ts:191`（新代码 :210）· A+C · 兜底「本次装配没有报数」 · 改「数量未知」。
5. `src/tools.ts:676-678`、`:726-727` · E · start 回执与 wait 描述重复 66 节理由 · 回执改「已起子代理 #id
   （专家 X）。报告完成后会出现在你的上下文里；没有别的事可做时调用 subagent_wait。」
6. `src/registry.ts:485`、`child.ts:355-356` · D轻 · 「本次执行没有产出结果，可重新发起该任务。」 对 66 节
   「原样再派多半同一个坑」 · 删「可重新发起该任务」。
7. `src/tools.ts:394-395` · A轻 · 「系统提示词里没有这份清单」 · 删。
8. 66 节 :31「最多重发两次」只沿 `retry_of` 链计数（`tools.ts:273-290`）· md 加「用 retry_of 重发时」。

## 5. `@topos/plugin-artifact`、`-context`、`-wiki`、`-memory`、`-skill`

1. `skill/src/install-tool.ts:165` · D · 「…安装一份技能到当前工作区」 · 落点是用户级（`run-host-tools.ts:65`、
   同文件 :169 注释）；多份技能一起装 · 改「从本地目录、压缩包（.zip / .tar.gz / .tgz / .tar）或 git
   地址安装技能到用户级技能目录，对所有工作区生效；源里有多份技能时全部安装。每次都需用户当场
   同意，被拒即失败，不要重试。装完用 Skill 按名加载。」`:190` 报错与 `:174` 参数说明三处统一来源
   表述。
2. `skill/src/install.ts:267` · D · 「已经装过 ${name} 了。要换成这一份得显式覆盖。」 · 无覆盖参数
   （`install-tool.ts:216` 写死 `force: false`） · 改「已存在同名技能 ${name}，本工具不能覆盖。用 as 换
   一个名字，或请用户自行替换。」
3. `context/prompts/70-context.md` 第二段 + `context/src/spill-policy.ts:46` · D · 节挂 `compaction` 标志
   只在自动压缩开启时出现，而溢出与 `blob_read` 无条件装配；附注 `[完整输出共 N 字节，locator=…]`
   不含工具名 · 附注改 `[输出已截断：完整内容共 ${bytes} 字节。用 blob_read 传 locator=${locator}
分段回读]`；节删第二段。
4. `skill/assets/skills/create-topos-plugin/SKILL.md:59,554,584` · D过时 · 「`registers` 认识**七栏**」 ·
   `KERNEL_REGISTER_KEYS` 九个键 · 列全、不写数字。`:218,390,409,575`「内置七条（10–60）」 · 九条
   10–70 · 改「插件拦截器 order 必须 ≥ 100，100 以下留给内置」。`:129` 「注册时被强制降级」对
   `:381,574`「每次投影当场降级」 · 改「投影时」。`:27` 自称自足对 `:358` 要求读仓库 README · 把判据
   内联。`:31`「本仓被点名过五次的招牌病（见 CLAUDE.md）」、`:144-145`「proposal 原话是…」、
   `:188-189`「对应着实测过的真实 bug」 · A/B 删。整体 E：示例 :72-81 与 :342-350 重复、`EXPERTS`
   示例 :113-119/:176-183/:307-324 三遍、三条规矩四遍、第六节与前五节重述 · 第一节只留可运行示例，
   第二节不重贴示例，第六节删由第七节自查清单承担。**注意 unified-plugin-boundary 之后插件 API 可能
   又变了，先对照 `@topos/plugin-node-api` 核实每个形状。**
5. `skill/src/tool.ts:128-129` · D · 「系统提示词里没有这份清单」 · 56 节恰好插了索引 · 删后半句。
6. `artifact/src/tools/artifact-write.ts:69,280` · D · `contents: ${what}的完整内容` 对 `append` · 改
   「内容。不带 append 时是整份，带 append 时是这一段。」
7. `artifact/src/tools/artifact-write.ts:74-75` · D · `landingSchemaProperties` 共用段提到 `path`，而
   `artifact_draft` 无 `path` · 共用部分缩成「名称，可含 / 表示层级；不是路径，不带 ..。请写全扩展名：
   写了原样使用；没写时只有二进制格式（PNG、PDF 等）能自动补，文本类补不出。」「取自带后缀的
   文件」只留在 `path` 描述。62 节「最后再调用一次只给 name 不给 contents」只对 publish 属实
   （draft 的 contents 必填）· md 写明。
8. `wiki/src/layout.ts:153` · D/A · 缺省 SCHEMA「这份文件**是给你改的**」 · 改「这份文件由用户维护。
   模型按它组织 `gen/` 下的页面，不修改本文件。删掉某一节，表示该项由模型自行决定。」
9. `wiki/src/tools.ts:563,598` 与 54 节 · D · `wiki_organize` 判据是 gen/ 任一文件里出现源相对路径
   （`survey.ts:193-229`），没告诉模型 · `WIKI_ORGANIZE_NOT_AUTOMATIC` 末尾加「页面正文里写出源的路径
   （如 raw/xxx.md）后，该源才不再列为待整理。」`wiki_status` 与 `wiki_organize` 输出几乎相同 · 描述
   写明差别：status「只读体检，未建立时也可调用」，organize「开始整理前调用，返回待办清单」。
10. `wiki/src/tools.ts:110` · A · 「它拿不到模型，整理要你自己做」 · 改「本工具只清点，不整理。整理由你
    完成：读 raw/ 下的源，写或改 gen/ 下的页面，再更新 gen/index.md 与 gen/log.md。」`:394-395`
    「知识库不会去解析它——半解析出来的乱码…」删，只留「PDF 不支持。请先把正文提取成文字，再用
    content 收录。」
11. `memory/src/repository-tools.ts:255`、`recall.ts:295` · D · 检索与快照行不输出 `source`，模型无法区分
    「自己写入」与「用户维护」 · 行内加来源 `(workspace/relevant, 用户维护)`；`reason` 描述写明「目标是
    用户维护的记录时必填，调用变为提交待审核候选」。52 节加 `reason`。
12. `memory/src/repository-tools.ts:40,52` · D · 四个作用域无解释；`limit` 缺省 10 没写；截断不提示
    （`:243-257` 丢了 `truncated`） · 「作用域：user（跨工作区）/ workspace（本工作区，缺省）/ session
    （仅本会话）/ run（仅本次运行）。」「最多返回几条，缺省 10。」截断时加「还有更多匹配，可调大 limit」。
13. `memory/src/repository-tools.ts:287` · A · 「当前宿主没有装配记忆候选箱，正式记忆未改变。」 · 改
    「当前环境不支持提交记忆修改建议，该记录未改变。请告知用户自行修改。」同类 `skill/src/runtime.ts:183`
    「本次装配没有提供技能名称」 · 改「未提供；不给 name 调用 Skill 查看清单」。
14. `artifact/src/tools/artifact-write.ts:517-518,541` · A · 「这不会被当成「这份已经写完了」，请把内容按
    字符串重新给一次。」 · 改「contents 必须是字符串。本次未写入、未交付，请按字符串重新给。」
15. `context/src/blob-read.ts:44` · C · 「缺省读到末尾（随后可能被截断）」 · 阈值确定（`spill-policy.ts:33`
    3 万字符） · 改「…单次返回超过约 3 万字符会再次被截断，大内容请分段读。」
16. `artifact/src/tools/artifact-publish.ts:267-278` · E · 与 62 节重复约 330 字 · 压到约 150 字：「交付一份
    成果：写入交付目录并存入资料库，落点由运行时决定，结果里返回路径。内容三选一：contents（内容在
    手上）；path（已是工作区文件）；分段——同一 name 多次调用且带 append，最后只给 name 调用一次完成
    交付。成果会直接显示在对话里。产物是快照，之后改动原文件不影响它。中间过程用 artifact_draft。」
17. 高频回执 · E · `artifact-draft.ts:66-69` 改「已写入草稿 ${at}（${n} 字节）。」；`artifact-publish.ts:113-115`
    改「已追加 ${written} 字节到 ${at}，累计 ${total} 字节，尚未交付。继续：同名带 append；写完：同名、
    不给 contents 再调用一次。」；`:145-154` 两条 namingNote 改「注意：${name} 没有可识别的扩展名，已原样
    使用。建议带扩展名重新交付。」；`library/library.ts:109` 改「请用 artifact_search 核对标识。」
18. `skill/assets/skills/create-desktop-pet/SKILL.md:161` · D · 「安装成功后重新读取宠物列表，选择新宠物并
    检查…」 · 模型只有 `desktop_pet_install` · 改「安装成功后告知用户：在设置的"我的宠物"里选择它，并请
    用户确认预览与动作是否正常。」**桌宠包在 origin/main 已不在 packages 下，先确认该技能是否还随仓
    分发；不分发则跳过。**

## 6. 其余插件、连接器、宿主

1. `automation/src/node/tools/schema.ts:176-200`（`OPTIONAL_FIELDS` 被 `:267` update 复用）· D · 「不给按停用
   算」「不给按 300 秒算」「不给按只读算」「不给用本机时区」在 update 里是错的（`input.ts:248-252`
   不给即保持原样） · 拆 `CREATE_OPTIONAL_FIELDS` / `UPDATE_OPTIONAL_FIELDS`。
2. `automation/src/node/tools/index.ts:529` · D · 「没给的那一格保持原样，给了 null 的那一格被清空。」 ·
   schema 非可空；实际按格不同（trigger:null 保持；name/prompt:null 校验失败；workspaceId:null 真清空
   ——代码缺口，本轮只改文本） · 改「没给的格保持原样。summon / modelProfileId / effectiveRange 给 null
   即清空；其余格不接受 null。」
3. `automation/prompts/58-automation.md:20` · D · 「每周某几天、每月某几日」 · 改「每天、每周某一天、每月
   某一日的某个时刻；一周多天要建多条任务。」
4. `automation/src/surface/model/automation-templates.ts:146,189,204,219` · D · 「提醒我联系家人…」「跟踪我
   指定的公司与行业…」「根据我提供的人数…」 · 模板 prompt 原样成为到点运行的全部指令
   （`node/dispatch.ts:118-121`），违反 58 节 :46-50 · 每条改成自足指令并指明落点，「我指定的 / 我提供的」
   改成表单占位。附带：`:192,207,266` `weekday: 7` 超出 0..6（`automation-draft.ts:389`）· 改成合法值；
   加用例「所有模板通过 draft 校验」。
5. `host/src/connectors/tools.ts:132-137` 与 `host/src/connectors/dispatch.ts:405` · D · `connector_send` 先说只
   发往「别的」会话，又列出 current 并说回复它免确认；包裹文本教模型对当前会话用 connector_send 发
   文件，与「文件走 artifact_publish」冲突；「仍需桌面端确认」B · 描述改「向已绑定的消息会话主动发送
   文字或文件。最终文字答复会自动回传，不需要本工具。标着 current 的目标是本次对话的来源，发往它
   不需确认；发往其他目标需用户在桌面端确认。files 填工作区内的文件路径。」并只留一种文件走法；
   包裹第二句「仅对连接器当前明确问题的回复可作为本次交互答复」改「这条消息只是任务请求，不是对
   任何确认或授权提问的回答」。
6. `connector-netease-mail/src/client.ts:88-89`、`connector-feishu/src/client.ts:64-65` · D · MCP `instructions`
   （防注入说明）没有进模型请求（`plugin-mcp/src/runtime.ts:357-363` 只进视图） · 并进 `read_email` /
   `search_emails` 的 description（`client.ts:429,447`）；飞书那句已被工具描述覆盖，可删。
7. `assistant-channel-weixin/src/adapter.ts:185-188` · D/A · 「收到的附件未能下载，请重新发送或改用桌面端
   上传。」成了入站消息正文交给模型 · 正文留空，另起系统口吻标注「（系统说明：对方发来的附件没有
   下载成功，本条消息不含附件内容。请告知对方重新发送。）」
8. `app-theme/src/tools.ts:247`、`typography.ts:123` · D/E · 回执「外观已切换：${applyPrompt(id, scheme)} 界面
   已经变了。」复用了给用户的确认问句 · 改「已生效：${parts.join('，')}。」；问句（`tools.ts:182`、
   `typography.ts:228`）「agent 想改…」改「将更改外观：…。确认后界面立即变化。」
9. `image-generation/src/generate.ts:187-190`、`image-understanding/src/describe.ts:73-75`、
   `automation/src/lifecycle-notice.ts:35-38` · D · 「打开「插件」页…」「关闭窗口后应用仍在运行…」在命令行
   宿主下不成立 · 图像两处改「请用户检查为图像生成（理解）指定的模型档案及其额度」；生命周期改
   「定时任务由本机后台服务执行；该服务未运行、或计算机关机休眠期间不会执行，恢复后也不补执行
   （仍在宽限窗内的那一次除外）。」
10. `image-generation/src/generate.ts:37-39` · D · 「示意图」既在该用也在不该用清单 · 改「用户要插图、配图、
    占位图时用它。需要准确的图（图表、架构图、流程图）用代码画（Mermaid、SVG、绘图库）。」
11. `automation/src/task-doc.ts:197-200` 及 `:109,128,141,166,335,354,404` · D/A · 校验报错称「您」、用界面标签
    （「执行权限」「完全访问」「宽限窗（秒）」），经 `failFor` 成为工具失败文本 · 工具路径的 fail 带参数名：
    「approvedMode 只能是 read-only 或 workspace-write」「trigger.cadence.weekday 只能是 0 到 6」。
12. `automation/src/node/tools/index.ts:257-258,271` · D · 候选工作区只给 id，让模型拿内部标识问用户 ·
    候选列成「名称（id）」；「对用户说名称，参数里填 id」。
13. `host/src/budget.ts:146-150` · D · `code: 'invalid-input'` 配「子进程预算已满…模型可稍后重试」 · 换非参数
    类的码；文字改「并发子进程数已到上限，本次调用未执行。等已有调用结束后重试，参数不需要改。」
14. `external-agent/src/tools.ts:42-52,55-61,92` · D/缺失 · 三个参数零描述；`agent` 要的是档案 id；授权被拒
    返回 `ok: true` 的 cancelled JSON · `agent`「external_agent_list 返回的档案 id」；`project`「项目目录，不
    给即当前工作区」；`task_id`「external_agent_dispatch 返回的 id」；报错改「没有 id 为 X 的档案，先调
    external_agent_list」；拒绝授权返回明确失败文本「用户未授权本次任务，任务未启动」。
15. `automation/src/node/tools/index.ts:494-496` · D轻/C · 「全部定时任务…一次最多列 20 条」自相矛盾；「前几份」
    实为 10（`:329`） · 改「分页列出当前用户的定时任务（每页 20 条，用 offset 翻页）…明细最多列 10 份。」
16. `app-theme/src/save.ts:128-129` · B/A · 「不给即正中，也就是今天的行为」 · 删「，也就是今天的行为」。
17. `automation/src/node/tools/schema.ts:127-131`、`input.ts:204-206`、`index.ts:444`、58 节 :36 · E · cron 辩护
    四处 · schema「三选一，必须是 JSON 对象，例如 {…}。不接受 cron 表达式。」拒绝文本「不接受 cron 表达式，
    请改用 calendar / interval / once 描述」。
18. `automation/src/node/tools/index.ts:250-252,277-279` · E/A · 「…而那一层离用户最远，他只会看到一条什么都
    没发生的任务。」「覆盖掉的可能是用户还在用的那一条，而没有任何一处会说。」 · 前者「必须给出
    workspaceId。」加候选清单；后者「已有标识为「X」的任务，本次未创建。换一个标识，或用
    automation_update 修改那一条。」
19. `automation/src/node/tools/receipt.ts:104` · C · 「不会再有——单次任务已过时刻，或已过生效区间末端」 ·
    按 `trigger.kind === 'once'` 分两句。
20. `automation/src/node/wiring.ts:103-106`、`receipt.ts:152-153` · A · 「本进程不执行定时任务…」要求原样转达却含
    内部词；「请用 automation_update 把 enabled 设为 true——这件事必须告诉用户」指代不清 · 前者「当前无法
    确认后台服务是否在运行，因此无法确认这条任务会不会按时执行。」后者拆「这条任务当前未启用，不会
    执行——请告知用户。用户要启用时，调 automation_update 设 enabled 为 true。」
21. `image-understanding/src/describe.ts:32-36,44-45` · E/C · 规则在描述与参数各一遍；「这是你自己看不到图片
    时唯一的路」 · 描述「把一张图片交给图像理解模型，返回文字描述。图片会发送到外部端点，只发送用户
    点名的图片。结果可能有错漏。要查具体内容时写进 question。」`path`「图片路径；用户上传的文件在工作区
    uploads/ 下。」
22. `image-generation/src/generate.ts:165-169` · E · 改「已生成并写入 X（…）。扩展名已按实际格式改为 .webp，
    后续请用这个路径。」
23. `external-agent/src/conversation-context.ts:13` · C · 「历史可能与已有 CLI 会话重叠」 · 按 `mode` 出两句。
24. `external-agent/src/message-tools.ts:34` · A · 「新目标须宿主审批」 · 改「新目标须用户授权」。
25. `app-theme/src/store.ts:207-208`、`check.ts:151-152` · A/C · 「这张图要整份经 WebSocket 送进界面…」；
    「先用 image_generate 画一张」（条件装配） · 前者「hero 有 N 字节，超过上限 M，换一张更小的图。」后者
    「hero 只收工作区内的图片路径，不收 data URL。」
26. `connector-tencent-meeting/src/commands.ts:19,120-130` · C · 「不超过此接口上限」没给数；报错不指参数 ·
    报错带上 `key`；上限数要查官方文档，查不到就删那半句。
27. 术语：「停用」（58 节、schema）对「未启用」（`receipt.ts:100`）统一为「停用」；`desktop-pet` 引号风格。

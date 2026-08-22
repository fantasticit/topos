# 任务与已知口子

## 已落地

- [x] **0** 提示词层可覆盖 id 白名单（`prompt/override.ts`，今天只放 `persona`）
- [x] **1** `PromptDirectory.origin` 改成必填，漏标即装配失败
- [x] **2** `registers` 加 `experts` / `ui` 两档 + 接上注册面 + 两个组合根叠进 `overlaySource`
- [x] **3** agent 定义带正文（`expert/agent-file.ts`，闭集六键、产出三样）
- [x] **4** 主 agent / subagent 按**三处点名**分派（`agents` 字段不参与）
- [x] **5** 自带技能 `<插件id>/<技能名>` 命名空间 + 只认 `skills[]` 声明
- [x] **6** 专家展示面 schema（`displayName` / `profession` / `displayDescription` / `tags` / `quickPrompts` / `category`）
- [x] **7** 专家团成员展示面
- [x] **—** 一次资源请求只摘要被请求的那个包（17× → 1×）
- [x] ~~**—** 预制专家换成 workbuddy 那套角色（8 位能力专家 + 3 个团）~~
      →**被用户否掉**：那一轮交的是 8 份没有正文的 JSON。见下。
- [x] **—** **`third/` 的 15 个包逐字照抄成随仓预制的专家包**（`@topos/experts`，
      30 份 agent 正文 + 32 份 SKILL 正文）。落点、边界、授信裁决见下。
- [x] **8 召唤**——「用户带着一个专家说话」成立了。落盘那个字段从
      `{ team: string | null }` 换成判别联合
      `SummonRef = { kind: 'expert' | 'team', id } | null`
      （`topos-host/src/session-team.ts`，旧形状仍读得回来）；`summon.ts` /
      `summon-rpc.ts` / `summon-log.ts` 三块分别管「召唤得动谁」「控制面那两下」
      「留在会话日志里」；装配侧 `run-wiring.ts` 的 `summonOf` 把主理人正文交给
      `AgentConfig.expert.definition`，`skillsFollowingSummon` 收的是**包 id**。
      界面侧 `SummonPicker` / `SummonChip` / `use-summon.ts` / `summon-commands.ts`。
- [x] **9** 目录页（卡片 / 分类 / 详情弹窗）——`SummonCatalog.tsx` +
      `SummonDetail.tsx` + `summon-catalog.ts`，`AppPanes.tsx` 长出「专家」
      「专家团」两个页签。分类由 `categoriesOf` 从数据派生（**按第一次出现的顺序**，
      兜底档恒在最后），**全仓没有一张写死的分类表**。
- [x] **8 的前半** **正文真的到达模型**：`childAgentConfig` 接上 `expert.definition`，
      两个组合根都把正文表递下去（原已知口子 ⑧）
- [x] **—** **资产整棵搬进来**（当时 1866 个文件 / 41,354,949 字节；现为
      **1842 / 38,146,554**，见口子 ⑮ 与 ⑲），53 处
      `【本机边界：…】` 注入全部撤除（原已知口子 ⑪）
- [x] **—** **`describeAsset` 读得懂 YAML 块标量与缩进续行**。撤掉注入之后当场现形：
      32 份自带技能里 **12 份**的 `description` 写的是 `description: |` / `description: >`
      加缩进正文，而 `catalog.ts` 那条 `^description[ \t]*:[ \t]*(.+)$` 抠出来的是
      **`|` 这个记号本身**——模型清单里那一行是 `- ui-designer/frontend-dev —— |`。
      上一版之所以没现形，正是因为注入的那段文字挡在记号前面。另有 `browser-use`
      一类的**不带记号的缩进续行**只取到前半句。判据在
      `topos-core/test/composition/catalog.test.ts`，变异实测三个变异体各红 1 / 3 / 1 条。

## 这一轮做了什么（照抄 + 接线）

**落点裁决：`packages/topos-experts/`，一个新的工作区包，不进 core、不进插件目录。**

- **不进 core**：`ppt` / `slide` 在 `DOMAIN_WORDS` 里，写进 `@topos/core/assets/`
  当场撞领域无关跳闸。这批角色（UI 设计师、后端架构师、PPT 专家）本来就偏向具体行业。
- **不进 `<home>/plugins/`**：那条路要逐个授信，而**授信账本回答的是「这些字节是不是
  用户从外面放进来的第三方代码」**——随仓发布的资产不在那个问题域里。三条理由整段写在
  `@topos/experts` 的文件头：① `@topos/core/assets/experts/*.json` 今天就随包发布、
  一处都不记账，同一批性质的字节不能有两个答案（写下这条时还并列着
  `@topos/plugin-team/assets/teams/*.md`，那三份已在口子 ⑭ 那一刀里退役，
  **例子少一个，理由不变**）；② 账本防的物理路径（模型往 `.topos` 下放目录）在
  安装包里不成立；③ **它们不进插件加载链**——加载器不 `import()`、不跑它们任何一行。
  ~~它们是**纯数据**，不注册任何东西。~~ →**这半句已经不成立，改掉了**：整棵树搬
  进来之后 `assets/` 下有 **248 个可执行源文件**，技能正文点名它们、由模型经 `Bash`
  跑，管得住的只有那次运行的沙箱档。理由①②仍然成立，垮的只有③里"纯数据"那三个字
  ——而③恰好是这三条里唯一直接谈危险性的。摊开写在 proposal 的
  「随仓分发的可执行内容」，口子 ⑯–⑱。
- **这条新路的边界写死在一个常量上**：`BUILTIN_EXPERT_PACKAGES_DIR` 只读本包的
  `assets/`，**收不了任何调用方给的路径**。能指路径就是给授信开了一扇通用后门。
- **内容闸一条都没免**：清单仍过 `parseExpertPackage`（闭集二十三键）、正文仍过
  `parseAgentDefinition`（闭集六键），工具面仍由部署给（两个宿主各一份
  `EXPERT_PACKAGE_DEFAULTS`），模式仍走 `read-only` 缺省。

**两个组合根都接了**（这条刻意对称，见已知口子 ②）：桌面在 `kernel-plugins.ts` 的
`fullBoot` 里先收预制的再走插件链；命令行在 `expertSuiteOf` 里叠，按进程记一份。

**一处刻意的行为改动**：`expertPackageSource` 现在也把**单专家包的那一位**算成派得动的
（`dispatchableOf`）。原来的规则抄自团队那一条（「主 agent 是被召唤的那位」），而团队
那条的理由是团章里「成员不许派子代理」——单专家包里没有团章、也没有成员，排除掉它的
结果是**这个包一个执行者都不贡献**，而 15 个包里有 12 个是这个形状。专家团的主理人
仍然不派出去。

## 召唤与目录页这一刀（第 8、9 步）

**先说这一节为什么存在。** 这一刀里有三条决定**改动了既有裁决**，而它们当初只写在
`AppPanes.tsx` 与 `slash-picker.ts` 的注释里——`design.md` 那一节
「一条必须先读的既有裁决」批评的正是上一轮干过的同一件事（「没有任何一份 change
记着这条裁决的理由，它只活在那行代码注释里」）。**一字不差重演了一次。**
代码注释保留（改代码的人先读到它），**裁决的家在 openspec**：

| 改了哪条既有裁决                                   | 论证搬去了哪里                                    | 代码里的原文                                                                 |
| -------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------- |
| 「专家页签已撤，专家不再由用户手工挑」→ **回滚**   | `design.md`「一条必须先读的既有裁决」下的裁决小节 | `AppPanes.tsx` 的 `summon` 那段 + `test/summon-catalog-pane.test.tsx` 头注释 |
| 「`/expert` 只能是插 mention」→ **两种语义并存**   | `design.md` D4 里「两种语义各绑各的 id 空间」     | `slash-picker.ts` 头注释 + `summon.ts` 头注释那张对照表                      |
| 「召唤落在当前会话上」→ **目录页那条另开一个任务** | `design.md` D4 里「召唤 = 新建一个任务」          | `AppPanes.tsx` 的 `onSummonTask` 那段                                        |

另外三条这一刀里定的，同样只活在代码/用例里，一并记下：

- **能力块关着时拒绝召唤专家团，两道闸**（`summon-rpc.ts` 的 `summon.select` +
  `run-wiring.ts` 的 `wiringFactsOf`，同一个 `assertSummonCapable` /
  `SUMMON_NEEDS_CAPABILITY`）。**第二道不是冗余**：它堵的是「先召唤、后关掉」那个
  时序洞——会话里躺着团队引用，`enabled.has('team')` 判否，于是**主理人正文照样进
  提示词、团队运行时却是 `undefined`**，模型读着一份派不动人的团章跑完一整轮，
  只在正文里道个歉（用户实测到的就是这一句），整条路上没有一处会响。
  闸放在 `teamRuntimeOf` **外面**也是裁决的一部分：放进去就只在这一块**开着**时
  才被调，永远不会响——第一版正是这么写错的。论证见 `design.md` D4。
- **为此删掉 `capability-wire.test.ts` 里那次顺手的召唤。** 那条用例的主张是
  「这一块关掉就连管理面也不装」，与召唤无关，去掉之后一字未减；留着则等于把上面
  那个缺陷**钉成合约**——闸一装它就红，而红的是一条从来没打算守这件事的用例。
  先例是本仓的 `approval.test.ts` 为「同意无效」干过的同一件事。理由逐字写在
  `topos-host/test/capability-wire.test.ts` 那条用例上方。
- **失败原因两路的投影修复。** `member.status` / `subagent.status` 两种帧上的
  `reason` 此前一个字都没读——**原因就在事件里躺着，屏幕上却一片空白**，而没有任何
  一处会报错。两路同一个洞、同一次修（`topos-app/src/transcript-member.ts` 与
  `transcript-subagent.ts`）。取值一律用 `stringOf` 而不是判真值：**空串与缺席是
  两件事**；且**取不到时落回旧值**——续传会重发状态帧而 `reason` 是可选的，
  抹掉的话那句话会在一次重连之后凭空消失。

## 未做

- [ ] **D3** 头像的宿主文件服务凭据（预制这批不带头像，等真有第三方专家插件）

## 已知口子

### ① 覆盖机制与自带技能今天**产线零调用者**——缺的是「召唤」那个动作

独立评审逐条 `grep` 确认，这几个符号今天没有任何产线路径走到：

| 符号                                | 处境                                                                                                                                                                                        |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AgentConfig.promptOverrides`       | **零产线写入方**。`grep -rn "promptOverrides:" packages/*/src` 为空                                                                                                                         |
| ~~`AgentConfig.expert.definition`~~ | **已接上**：`childAgentConfig` 按专家名从 `definitions` 里取，两个组合根都递（见「这一轮做了什么」）。`plugin-team/member.ts` 仍只填 `toolNames`——团队成员那条路还没接                      |
| `roster.persona`                    | `loadExpertRoster` 算得出来，**仍然零消费者**：它是「被召唤的那一位」的正文，而召唤是第 8 步                                                                                                |
| `skillsFollowingSummon`             | 它按 `namespace === summoned` 过滤，而 `summoned` 来自 `readSessionTeam`（**团队名**），`namespace` 是**插件包 id**——两个不同的名字空间，那个 filter 永远为空，函数恒走早返回、原样吐回入参 |

**链条断在最上游：全仓没有「召唤」这个动作**（`grep -rni "summon" packages/*/src` 只命中注释）。

也就是说「自带技能跟着主人走」这条**在产线上一次都不会发生**。机制、判据、闸门都立住了，供给方没接。

**这不是本轮的失职**（第 8 步本来就没排进这一批），但**必须写在这里**——否则下一个人会以为它在跑。

**接上正文那一轮的更新**：`AgentConfig.expert.definition` 与 `promptOverrides` 那条覆盖
机制现在**真的在产线上跑**（子代理），有一条端到端用例钉着模型收到的那份系统提示词
（`topos-host/test/prebuilt-expert-persona.test.ts`）。但表里另外两行**一个字没变**：
`roster.persona` 与 `skillsFollowingSummon` 仍然零调用者，因为它们要的是「召唤」那个
会话状态，不是「按专家名查一份正文」。**打通子代理没有顺带打通召唤。**

**第 8、9 步落地之后再核一遍（逐条 `grep`，2026-08 实测）——这张表现在两行成立、两行不成立：**

| 符号                            | 今天                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `skillsFollowingSummon`         | **已接上，恒空转结束**。`run-wiring.ts` 的 `wiringFactsOf` 递的是 `summon.ref?.id`（**包 id**，与命名空间同一个键空间），不再是团队名。判据落在模型收到的那份技能清单上（`topos-host/test/summon-wire.test.ts`）——**它空转时不报错**，所以断言只能落在那一层                                                                                  |
| `AgentConfig.expert.definition` | **两条路都接上了**：子代理走 `childAgentConfig`，召唤走 `run-wiring.ts` 的 `summonOf` → `facts.persona`                                                                                                                                                                                                                                       |
| `roster.persona`                | **仍然零产线消费者。** 产线取的是 `roster.lead`（一份 `AgentDefinition`），覆盖由 core 在 `composition/agent.ts` 里自己 `personaOverrideOf` 出来。`ExpertPackageRoster.persona` 这一栏只有用例在读（`roster.test.ts` / `node/expert-package.test.ts` / `builtin-packages.test.ts`）——**召唤打通了也没有顺带打通它**，它是同一件事的第二份算法 |
| `AgentConfig.promptOverrides`   | **仍然零产线写入方。** `grep -rn "promptOverrides" packages/*/src` 只有 core 自己的定义与 `agent.ts:262` 那次展开；宿主两条路都走 `expert.definition` 那个入口。这一栏与 `roster.persona` 是同一笔账：**同一条覆盖机制留了两个入口，产线只用其中一个**                                                                                        |

**下一个人别再照旧表下结论**：`roster.persona` / `promptOverrides` 这两行**不是"等第 8 步"**
——第 8 步做完了，它们照旧空着。要么给它们找到真正的用处，要么删掉，摆在那里的现象是
「看起来有两条路，实际只有一条在跑」。

### ② `@topos/cli` 上**插件**带来的专家包仍不生效（预制那批已经对齐）

**收窄了一半。** 随仓预制的那 15 个包命令行与桌面**逐字一样**（`expertSuiteOf` 里叠，
按进程读一份），那条不对称的理由（「同一批改动里刚为『命令行与桌面必须给同一个答案』
造了共享模块」）在这一半上不再成立。

**剩下的那一半照旧**：`topos-cli` 仍然不调 `collectExpertPackages`，因此
`<home>/plugins/` 下第三方专家包的成员与正文在命令行上一个都没有；桌面两条都收。
这条**仍然没有那句「为什么这次不一样」**。

### ③ `plugin-team/assets/teams/` 没有领域无关跳闸用例

`DOMAIN_WORDS` 那张表在四处（core 三处、plugin-skill 一处），**`plugin-team` 没有**。这一批往它的 `assets/teams/` 里新写了三份 TEAM.md，一份都没过闸。

### ④ core 的「领域无关」被拉紧了一格，而机检拦不住

旧的八位是**过程动词**（调研 / 拆解 / 审阅 / 实现）——任何领域都有这四个动作。新的八位有三位是**软件职业**（架构师 / 开发工程师 / 交付总监），`engineer.json` 的描述逐字是本仓的 TDD 规则，`category` 直接叫「工程」。

`DOMAIN_WORDS` 过得去，只是因为那张表从头到尾针对的是宿主的幻灯片业务（`ppt` / `slide` / `母版`），**它从来没问过「这份资产偏向某个行业吗」**。

CLAUDE.md 写着「领域无关，有三条跳闸用例守着」——守着的是一个具体域，不是这条性质。两条出路，**都要有人决定**：把裁决写下来（「core 的预制资产接受偏向软件开发，理由是 X」），或者把这批角色挪到一个插件包里。

### ⑤ `model/cache.ts` 被 git 当二进制，脱离评审

文件里有两个真 NUL（`join('\0')` 写法），于是 `git show` / `git diff` 对它**一个字都不显示**——任何 reviewer 都看不见它的改动。本轮 `3361671` 改过它（10333→10986 字节），评审是 `tr -d '\000'` 之后手工比出来的。

修法：改 `join('�')` 转义写法，或加 `.gitattributes: *.ts diff`。**不修的话这个文件永远脱离评审。**

### ⑥ `.svg` 不过 `registers.ui` 那道闸

`plugin-assets.ts` 的 `CONTENT_TYPES` 里 `.svg` 走 `image/svg+xml`，不受 ui 闸管（图片那条路要活着）。SVG 内嵌 `<script>` 在同源 iframe / 直接导航下会执行。

**今天不可达**（`pluginAssetUrl` 全仓只有一个消费者，只探固定的 `ui/index.js`），但头像那条路一旦接上，**接的方式必须是 `<img>` / `background-image`，不能是 iframe / object**。

### ⑦ ~~预制专家没有 agent 正文~~ → ~~展示面认得但不产出~~ → **已解决到 `summon.list` 为止**

正文有了（30 份，逐字照抄）。**展示面也产出了**：`profession` 与 `quickPrompts` 补进
`expertPackageDisplayOf`（其余四栏上一轮已产出），六栏经 `summon.ts` 的 `displayOf`
走到 `SummonListing`；团队的 `members` 从 `string[]` 换成
`{ id, displayName, profession, role }`，主理人在第一位。`{en, zh}` 仍走 `localized.ts`
那一条降级，**只此一处**。判据落在 `topos-host/test/summon-display.test.ts`。

`SummonListing` 上那条**回退的界线**（本刀的裁决，界面照此接）：

- **内容那一栏永远要有话说**——`displayDescription` 缺省逐字回退到 `description`，
  回退在宿主这一层做完、界面上无痕（D1）；两栏仍然分开报，不许合并。
- **身份那两栏必须说得出「没写」**——`displayName` / `profession` 原样透传、没写就
  缺席。宿主替它回退的后果是卡片上一大一小两行同样的字，而界面读不出那是"还没有
  人名"（`topos-app/src/summon-catalog.ts` 已经为这个信号写下判定）。

**没解决的三条，逐条记下来：**

1. **`category` 补了中文名，做法是把源里那一栏补成 `{ en, zh }`，不是建映射表。**
   源里 `categoryId` 是 `plugin.json` 里**唯一没做 `{ en, zh }` 的一栏**（`displayName`
   / `profession` / `tags` / `quickPrompts` / `defaultInitPrompt` 全是双语），且全树没有
   分类表——所以中文名是**我们补的，不是读来的**，这一点要说清楚。
   **裁决（用户拍板：「有 zh 中文名，应该优先展示」）：把 13 份随仓清单里的
   `categoryId` / `category` 补成 `{ en, zh }`，走已有的 `localized.ts`（zh 优先）。**
   代码一行没改——那一栏本来就过 `localizedTextOf`，页签仍由界面 `groupBy` 派生（D5），
   仍然没有任何一处写死分类表。中文名沿用 core 那 8 份 `ExpertConfig` 已有的词汇：
   `01-ProductDesign → 产品与设计`、`02-Engineering → 工程`（这两条与 core 逐字相同，
   免得同义的两批卡分成两个近义页签）、`04-DataAI → 数据与 AI`、
   `06-ContentCreative → 内容与创意`、`10-ProjectQuality → 项目与质量`、`tool → 工具`。
   **保留的代价**：源里的序号（`01-` / `02-`）随之丢失，而它原本可以定页签顺序——
   今天的顺序按首次出现，不受影响；哪天要按源的次序排，得把那个 id 另存一栏。
   **这句「哪天」写早了，第 9 步已经把它变成现在时**：目录页的
   `categoriesOf`（`topos-app/src/summon-catalog.ts`）**按第一次出现的顺序**排页签，
   注释里写着「排序不按数量：数量会随着装了什么插件而变，同一个人两次打开看到的
   顺序不一样，而页签是靠位置记住的」——也就是说它**需要**一个稳定的外部次序，
   而源里唯一提供过这个次序的东西（`01-` / `02-` 那两位数字）**在盘上已经不存在了**
   （实测 13 份清单里那一栏现在是 `{ "en": "Product & Design", "zh": "产品与设计" }`
   这种形状）。所以这不是「将来的一个选择」，是**做目录页时就已经没有原料的问题**：
   今天的页签次序等于"哪个包先被读到"，而那由目录遍历顺序决定。
   **新增的风险**：13 份各写各的中文串，写歪一个就多一个只有一张卡的页签，而解析器、
   类型、界面三处都不会响。`topos-host/test/summon-display.test.ts` 末尾两条守它
   （断取值的闭集 + 断 `工程` 那五个包真的还在同一格），变异实测红 2 条。
2. **`avatar` 不进 `SummonListing`。** ~~实测 `packages/topos-experts/assets` 下零个
   图片文件~~——**那个前提已经作废**：`avatars/` 整棵搬进来了，26 张 png 就在
   `packages/topos-experts/assets/<包>/avatars/` 下。**结论不变，理由换了一条**：
   给出一条相对路径而没有把它变成 URL 的机制（D3 文件服务整条推后），界面拿到的
   仍是一个用不了的字符串，而第一个接它的人会去发明一条取件路。降级路径本来就要有
   且已经有：按名字哈希取色 + 图标。**等 D3 那一轮补的是 `avatarUrl`（URL，不是
   相对路径）——形状会不一样，今天先给就是给一个必然要改的形状。**
   现在少的只有那一条取件路，不再是资产本身。
3. **`defaultInitPrompt` 仍然认得不产出**：实物里它逐字等于 `quickPrompts[0]`。

### ⑧ ~~成员的人格正文没有传给子代理~~ → **已解决**（子代理那条），团队成员那条还没

`childAgentConfig` 现在按专家名从 `definitions` 里取，端到端用例钉在模型收到的那份
系统提示词上（`topos-host/test/prebuilt-expert-persona.test.ts`：子代理那次请求里是
`析客` 的正文，宿主那句「你是 **Topos，用户的智能管家**」不在了）。

**没解决的**：`plugin-team/member.ts` 走的是另一条路（`memberAgentConfig`），它仍然
只填 `toolNames`。一个**团队成员**被派出去时用的仍是宿主的人格。

### ⑨ 专家包仍必须是内核插件

`package.json` + `toposKernel` + 一个 `entry`。`third/` 那种纯数据包装不进来。这是**刻意的**：主 agent 的正文会替换 persona、自带技能会进 `system.prompt` 事件，那些字节必须过同一本授信账。代价是专家包作者得放一个空的 `index.mjs`。

### ⑩ 预制的 27 位专家把专家清单撑大了 7.7 KB，而没有开关

实测：`expertCatalogOf` 对这 27 位吐 **27 行 / 7,752 字符**，它整份进
`{{expertCatalog}}` 那一节，也就是**每一次模型请求都发**（技能那边有「跟着主人走」
的作用域，专家这边没有）。

**今天关不掉**：`CAPABILITY_BLOCKS` 那排开关管的是能力块，没有「装不装这批预制专家」
这一格；`<home>/plugins/` 那条至少还有一次授信可以拒绝，随仓这条连拒绝的地方都没有。
正确的解法在第 9 步（目录页里逐个启用），在那之前这是一笔明知的代价，不是没看见。

### ⑪ ~~技能正文点名了没进仓的脚本与模板~~ → **已了结：整棵搬进来了**

用户的裁决，原话：**「专家需要的能力是自闭环的，它自带 skill 补了能力」**。

上一版只搬正文（77 个文件），把 `scripts/` / `references/` / `templates/` /
`canvas-fonts/` / `avatars/` / `license/` 整棵子树留在仓外（**1834 个文件、44 MB**），
然后在 `description` 里注入 53 句「本仓做不到」。**那句话大部分是我们自己造成的**：
`ppt-implement` 自带 660 个模板 + 91 个脚本，那正是它产出 pptx 的整条链。

现在 `packages/topos-experts/assets/` 是 **1842 个文件 / 38,146,554 字节**（当时记的是
1866 / 41,354,949；后来用户裁决删掉 24 个无证 `.ttf`、拿掉两处 `author.name`——
另有 2,687 字节的对不上，成因见 proposal 的规模表），除 `.codebuddy-plugin/`、
`.downloaded_at` 与那 24 个字体之外与 `third/` 逐字节相同
（62 份被解析器读的正文另有 10 份必需偏离，见 proposal）。

**判据不是「函数有返回值」，是那个脚本真的在**，三处钉着：

- `topos-experts/test/assets-tree.test.ts`：正文点名的相对路径逐条查存在
  （两种写法各一条，实测 237 + 7 条），每个字体与它**同族**的 OFL 同目录
  （判据一度是「目录里有没有任意一份许可证」，那是零区分力的，已改按字族配对——
  见口子 ⑮），`.codebuddy-plugin/` 一个都没跟进来；
- `topos-host/test/expert-skill-dir.test.ts`：从**带命名空间的技能名**取到目录，
  `document-skills/docx` 正文点名的 `scripts/office/unpack.py` 真的在里面；
- 变异实测：把那两棵子树分别移走，上述用例各红一条。

**44 MB 进仓这件事如实记在这里**：`package.json` 的 `files` 含 `assets`，
因此它也进发布物。这批字节不过 ESLint / Prettier（`tools/lint-scope.mjs` 的
`isSkillAsset` 已经圈了 `packages/topos-experts/assets/`——格式化工具改写模型真正
读到的字节，是照抄这条裁决最容易被悄悄破坏的地方）。

**留下的口子**：`third/` 那三份 `skills/minimax-docx/.gitignore`（`obj/` `bin/`
`*.user`）跟着照抄进来了。今天它们一个文件都没挡住（那三个目录在源里就不存在），
但它们是**目录级** gitignore——哪天有人在那底下生成 `obj/`，那批字节会静默不进版本库。

### ⑫ `PLUGIN_EXPERT_SHADOWED` 的错误信息对预制的那批说不对话

一个第三方插件贡献了与预制专家同名的专家时，`pluginLayer` 会抛（这是对的——静默顶掉
才是事故），但那句话让用户「去 `<AGENT_HOME>/plugins/` 删掉其中一个」，而其中一个
根本不在那个目录里。今天撞不上（27 个名字与 core 那 8 个、彼此之间都不重），
但它是一句会指错路的错误信息。

### ⑬ 裁决：core 那 8 份 `assets/experts/*.json` **保留**，与预制的 27 位并存

**先量了再定。** 把 `packages/topos-core/assets/experts/` 整个移走再跑全量：
**41 条红 / 17 个文件 / 7 个包**（core 8/5、plugin-team 15/3、host 9/5、cli 5/1、
app 2/1、plugin-skill 1/1、plugin-subagent 1/1）。与上一轮实测的 42/19/7 同一个量级。

**为什么保留**，三条，任何一条单独都够：

1. **它们不是同一层东西。** 那 8 份在 `expertsWithPlugins` 的**包自带**那一层，预制包
   在**插件**那一层（更低）。删掉上面那层不会让下面那层顶上来——名字都不一样。
2. ~~**三个内置团队按名字引着它们。**~~ →**这一条已经作废**：那三份 `TEAM.md` 在
   口子 ⑭ 那一刀里退役了，那 15 条红随之消失。**保留的理由因此只剩两条**，
   而下面第 3 条仍然够——但这个数字要重测一次才算数，别再引用 41/17/7。
3. **`topos-app` 的 `agent-identity.ts` 有一条跨包用例逐字比对它们的 `profession`。**
   本轮明确不碰 `topos-app`。

**代价如实说**：现在同一个 `product-director` 有两份东西——core 的 JSON（无正文，
今天已经没有任何团队引用它）与 `product-strategy-team` 包里的 md（有正文，
作为团队主理人**不派出去**）。它们不撞名（主理人不进专家清单），但**同一个概念有两份
数据**，而口子 ⑭ 消掉的是团队那一层的重复，不是这一层的。

### ⑭ ~~三个团队有两份并行的表示~~ → **已了结：`TEAM.md` 退役，以 workbuddy 那套为准**

用户的裁决，原话：**「team.md 都不对，全部采用 workbuddy 的专家、专家团设计模式」**。

**做法**：随仓预制的团队只剩**专家包**一种表示。`plugin-team/assets/teams/*` 三份
`TEAM.md` 删除，`createBuiltinTeams()` / `BUILTIN_TEAMS_DIR` 退役，
`package.json` 的 `files` 去掉 `assets`。

| 旧（已删）      | 新（唯一）              |
| --------------- | ----------------------- |
| `research-team` | `gpt-researcher-team`   |
| `product-team`  | `product-strategy-team` |
| `software-team` | `software-company`      |

**团章落在主理人的正文里，这是对着实物定的，不是推的。**
`third/team/product-strategy-team/agents/product-director.md` 开头就是
「# 产品战略团队 - 主理人」+ 一张成员表 + 「团队协作机制（铁律）」+ 「标准工作流（SOP）」
——`TeamConfig.charter` 那段文档要求的东西一样不缺，而且比我们那三份 `TEAM.md` 写得细。
workbuddy 没有第二个地方放它。

**顺带证明了两种表示不是可以互转的两个写法**：那份正文里有 `## 团队成员` 这样的
二级标题，而 `parseTeamConfig` 的 `splitSections` 见到不认识的 `## 标题` 当场抛
（`team_create` 的入参说明也逐字写着「正文里要分小节就用三级标题」）。
**一个装得下，一个装不下**——这也是 `TeamSource` 从「吐 `TEAM.md` 原文」改成
「吐 `TeamConfig`」的直接理由：硬给专家包编一份文本表示，就是把刚合并掉的
「两份表示」又造回来。

**落点**：`@topos/plugin-team` 的 `from-package.ts` —— `teamFromExpertPackage`
（一个包 → 一份 `TeamConfig`）、`expertPackageTeams`（一批包 → 一个只读来源）、
`overlayTeams`（工作区自己写的盖过它们）。两个组合根都接了
（`host/src/team-source.ts`、`cli/src/commands/expert-team.ts`）。

**爆炸半径实测**：移走那三份 `TEAM.md` 再跑全量是 **9 条红 / 6 个文件 / 2 个包**
（plugin-team 2/2、host 7/4），全部是「内置团队清单不能是空的」那一类断言。
与 core 那 8 份专家 JSON 的 41/17/7（口子 ⑬）不是一个量级——退役这一刀便宜得多，
这是「拿数字说话」之后才定的。

**`TEAM.md` 这个文件格式保留**，只是不再表示随仓预制的团队：`<ws>/teams/<名>/TEAM.md`
仍是用户与 `team_create` 手写一个团队的落点，`createNodeTeamSource` 与
`cli` 的 `scaffold` 一个字没动它。

**端到端判据**（`host/test/prebuilt-team-charter.test.ts`）：带上
`product-strategy-team` 跑一轮，主理人正文里那句「所有跨成员的信息流必须经主理人中转」
真的在系统提示词里；`work_create(assignee: member, member: requirement-analyst)`
真的起了一次成员运行，那条工作项落 `done`。

**顺手挖出并修掉的一个真 bug**：成员执行体按成员名解析专家用的是
`parent.session.workspace.experts`（工作区那一层），而装配那一侧用的是组合根叠好的
那一份——**「这个成员存不存在」在一次运行里有两个答案**。预制团队搬进专家包之后当场
现形：建项通过、编排权放行，推进到进行中却只得到一条通知「没有名为
requirement-analyst 的专家」，那条项从此停在进行中。现在专家来源由装配点经
`TeamRuntimeConfig.experts` 交下去，`MemberStarterOptions.experts` 必填。

### ⑮ 24 个 `.ttf` 没有同族许可证——**已了结：全部删除**

**这条口子是换判据之后才现形的，之前它被一条零区分力的断言盖着；现在它被删文件了结。**
下面前半段保留当初的记录（判据是怎么把它挖出来的），处置写在末尾的「已了结」。

`assets-tree.test.ts` 那条「每个字体旁边都有 OFL」原先问的是「这个目录里有没有
**任意一份**许可证」。实测：把每个 `canvas-fonts/` 的 27 份 OFL.txt 删到只剩 1 份，
用例照绿；而真实的 24 个缺口它一个都没报。判据改成**按字族配对**
（`基名.split('-')[0]` 要在同目录找得到 `^<族名>.*(OFL|LICENSE)`）之后，
当场列出 24 个：

| 字族              | 缺证的文件                                       | 涉及的包                                                                        |
| ----------------- | ------------------------------------------------ | ------------------------------------------------------------------------------- |
| `IBMPlexSerif`    | `-Bold` / `-BoldItalic` / `-Italic` / `-Regular` | `backend-architect` / `frontend-developer` / `senior-developer` / `ui-designer` |
| `InstrumentSerif` | `-Italic` / `-Regular`                           | 同上四个包                                                                      |

（4 + 2）× 4 = 24。

**根因在上游**：这两族是 `frontend-dev` 技能的 `canvas-fonts/` 原样搬进来的，上游那份
子树里就没带它们的证。全仓 `grep -i 'IBMPlexSerif\|InstrumentSerif'` 在非 `.ttf` 文件上
**零命中**；包一级的 `license/` 目录里只有**同名不同族**的 `IBMPlexMono-OFL.LICENSE` 与
`InstrumentSans-OFL.LICENSE`——名字像，不是同一族，不能算数。

**曾经怎么处置的**：`packages/topos-experts/assets/**` 是第三方资产，**一个字节都不许动**
（口子 ⑪ 的裁决），所以这 24 个只能如实登记，不能就地补证。用例里写成一份具名的
`KNOWN_UNLICENSED_FONTS`，逐个列名、不写通配，断言是 `toEqual(清单)`。

上面写着「要了结这条，得回上游要这两族的 OFL，或者换成两族有证的替代字体（后者要改
资产，与口子 ⑪ 的裁决冲突，得先推翻它）」。**用户选了第三条路，并且顺手推翻了那条裁决。**

#### 已了结：24 个文件全删

**用户原话：「没有许可证的字体拿掉」。** 这是对口子 ⑪ 那条「一个字节都不许动」的一次
定向推翻，而它推翻得有道理：那条裁决防的是**把别人的东西删残**（上一版删掉 `scripts/`
与 `templates/` 再声明技能做不到，就是那个错误），可这 24 个文件恰恰是**别人没有给我们
分发权利的东西**——留着不是尊重上游，是替上游背一个合规问题。

**动手前先证明了删掉不会造成静默降级**，这一步是硬前提（删一个被正文点名的字体，现象是
模型照着排完版、运行时才发现字体不在，没有任何一处会报错）：

| 查什么                                                  | 命令                                                                                    | 结果                                                                                                                                               |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 两族字体名在全仓有没有被点名                            | `grep -ril 'IBMPlexSerif\|InstrumentSerif' .`（排除 `node_modules` / `.git` / `third`） | 只命中**我们自己写的两份**：那条守卫用例、本文件                                                                                                   |
| 带空格的显示名（`IBM Plex Serif` / `Instrument Serif`） | `grep -ril` 同上                                                                        | **零命中**                                                                                                                                         |
| 资产树里有没有任何脚本/模板/配置枚举字体文件            | 在 `assets/` 下 `grep -rn '\.ttf'`（全部文本后缀）                                      | **`.ttf` 这个串出现 0 次**                                                                                                                         |
| `canvas-fonts/` 是怎么被正文用的                        | `grep -rn 'canvas-fonts'`                                                               | 四份 `frontend-dev/SKILL.md` 只把它当**目录整体**提到（第 63 行目录树、第 530 行「Sparse typography from `canvas-fonts/`」），一个字体文件都没点名 |

**删了什么**：正是上表那 24 个，**逐条与 `KNOWN_UNLICENSED_FONTS` diff 过、完全一致**，
共 3,205,616 字节。

**删完的状态**：每个 `canvas-fonts/` 是 48 个 `.ttf` / **27 个字族 / 27 份 OFL，一一对应**
（此前是 29 个字族对 27 份证）；全树 `.ttf` 216 → **192**，许可证份数不变。

**用例随之收口**：`KNOWN_UNLICENSED_FONTS` 整个删掉，断言成了 `toEqual([])`——**那是这条
判据本来就该有的样子**，放行清单从来只是一个临时物。`checked` 的下界从 `> 200` 调到
`> 150`（盘上实测 192，留出上游增删的余量），它挡的仍然是「walk 失手时空表恒真」。

**变异实测（两条，都咬住了）**：① 把 `ui-designer` 的 `Lora-OFL.txt` 临时移走 → 当场红，
逐条列出 `Lora-{Bold,BoldItalic,Italic,Regular}.ttf` 四个；② 往回塞一个
`IBMPlexSerif-Regular.ttf` → 当场红，列出它。两次都用 `shasum -a 256` 逐字节还原并复核。

**遗留一处不准确，本轮没有动**：`frontend-developer/README.md:22` 是**上游的致谢正文**，
写着「共 27 个字体家族，均遵循 OFL-1.1，包括 …IBM Plex Mono/Serif、Instrument Sans/Serif…」。
删完之后那句话的**数字反而变对了**（27 对 27），但枚举里两个 `Serif` 已不在盘上。改它等于
重写别人的致谢文本，用户裁决没覆盖这一条，**留着并记在这里**。

### ⑯ 「自带技能跟着主人走」是**清单作用域**，不是文件系统作用域

第 5 步那条裁决（`skillsFollowingSummon`）管住的是**模型看得见哪些技能**：没召唤谁，
谁的技能就不进 `{{skillCatalog}}`、不进 `system.prompt` 事件。**它一个字节都没有挡住
文件系统。**

`tools/guard.ts` 的 `guardReadPath` 走 `resolveFromWorkspace` 解析路径，**不判边界**
（那个函数的注释第一句就是「以工作区根为基准解析一个路径，**不判边界**」；
「工具面的读一律不设防」是本仓有理有据的既有裁决，三个沙箱后端也都不限制读）。
这条路上唯一的拦截是一份**点名的凭证黑名单**（`scope/runtime-access.ts` 的
`credentialPaths`），它防的是运行时自己的凭证，不是别的什么。

于是：**一个完全没有召唤任何专家的普通会话**，只要工具面里有 `Read` / `Glob` /
`Bash`（缺省就有），就能列举并执行 `packages/topos-experts/assets/` 下那 248 个脚本。

**召唤在攻击面意义上不是闸，是导航**：它减少模型的注意力成本（把 32 条技能正文
摆到它眼前），**不改变它的能力上界**。把「跟着主人走」当成隔离来读，是这一节最容易
犯的错——那条裁决当初解决的问题是**上下文预算**（清单从 1.7 KB 涨到 9.2 KB，每一步
都发），从来不是隔离。

### ⑰ `danger-full-access` + `setup.sh` 是一条**正常路径**，而那一档一层都不包

这批资产的**正常用法**就是把档位调上去：`minimax-docx/scripts/setup.sh` 要 `sudo`、
要写 `$HOME/.bashrc`，`read-only` 与 `workspace-write` 两档都跑不完它。用户为了让这个
专家能干活而调档，不是误用。

而 `danger-full-access` 那一档，`tools/bash.ts` 的 `planLaunch` **显式绕过沙箱**
（`isUnrestricted(policy)` 为真时直接 `return { kind: 'launch', argv }`，一层都不包）。
末端因此是一次**不经任何约束**的 `sudo apt-get install` + 从网上下一个脚本执行 +
改用户的 shell 配置。

**宿主给出的全部提示是每轮一条 `RUN_UNCONFINED` warn 帧**（`run-driver.ts`）。

这不是在说那条绕过写错了——它是刻意的（「绕过是一条看得见的分支，而不是 provider
内部的一个 if」，`exec/policy.ts` 的 `isUnrestricted` 文档）。这里要记的是**组合**：
那条裁决当初面对的是「模型自己编一条命令」，现在它面对的是 504 行现成的提权脚本，
而**中间没有多出任何一次确认**。

### ⑱ 供应链：188 处 tarball 钉在第三方镜像上，而安装那一步由模型跑

`ppt-implement/skills/ppt-implement/scripts/export/package-lock.json`（52 处
`"resolved"`）与 `templates/frontend/yarn.lock`（136 处 `resolved`）把依赖 tarball 全部
钉在 `mirrors.tencent.com`；同一个技能的
`scripts/setup-project.js:74` 是 `execSync('npm install')`。

也就是说：模型跑那一步时，**依赖不走用户配置的 registry**，走的是清单里写死的那一个。
这与「资产逐字照抄」是同一条裁决的结果（改它就是改资产），**代价如实记在这里**，
今天不动。

### ⑲ `document-skills` 把 `CodeBuddy` 写死成用户 Word 文档的作者——**已了结：全树 0 处**

**本节记的是当初的状况，处置写在末尾。** 当初全树 `CodeBuddy` **32 处 / 16 个文件**。
其中两处是 `expert.json` 的 `author.name`（`data-analysis` 的 `CodeBuddy`、
`document-skills` 的 `CodeBuddy Teams`），本节原先判它们是「正确署名，应当保留」——
**那个判断已被用户推翻**（见末尾与 proposal 的「署名住在这份文档里，不在数据里」）。
要点名的是另外那些：

- `document-skills/skills/docx/SKILL.md:303`：
  **"Use \"CodeBuddy\" as the author" for tracked changes and comments**，
  后面 9 处示例 XML 全是 `w:author="CodeBuddy"`；
- `docx/scripts/comment.py:222`（`author: str = "CodeBuddy"`）与 `:298`
  （`--author` 的 `default`）；
- `office/pack.py:79`（`author = "CodeBuddy"`，三份技能各一份）。

**这与「删掉别家身份指令」是同一性质的问题，而且更硬**：身份指令只影响模型的自称，
这一条**写进用户交付的 `.docx` 元数据、跟着文件流出去**。删身份指令的理由逐字是
「抄进来就是让我们的模型自称别人家的产品」——一份由 Topos 生成、修订记录署名
`CodeBuddy` 的合同，比模型在对话里自称一次严重。

**当初为什么维持现状**：用户的裁决是照抄（口子 ⑪ / ⑭），而这是资产内容。
**当初为什么必须点名**：那条「扫全树钉住」的用例（`topos-experts/test/builtin-packages.test.ts`）
只扫身份指令那两块字样，**扫不到这个**——它当时没有任何一处守着。

#### 已了结：判据补上了，`CodeBuddy` 全树 0 处

`builtin-packages.test.ts` 现在有第二条用例「别家的产品名没有挂在产出上，也没有写进给
模型的指令里」，扫 `.md/.py/.js/.mjs/.cjs/.sh/.json/.cs/.txt`，禁 `CodeBuddy` 与
`CLAUDE_[A-Z_]+` 两个串，上面点名的 `SKILL.md:303` / `comment.py` / `pack.py` 那批已随之
清掉。**判据为什么这么窄（不禁所有厂商名）写在那条用例的注释里**——Apache-2.0 要求的
署名、把厂商名当技术事实陈述、真在调用的服务，三类刻意放行。

**本轮补上的最后一格**：那条用例原先**整个跳过 `expert.json`**，注释理由是「出处元数据，
删掉等于抹掉别人的署名」。用户裁决删掉 `author.name` 之后这个前提不成立了，例外已去掉，
判据覆盖 `expert.json`（`.json` 本来就在后缀白名单里）。

**实测现状**：`grep -rl CodeBuddy packages/topos-experts/assets/` **零命中**（不限后缀）。
**变异实测**：把 `"author": {"name": "CodeBuddy"}` 塞回 `data-analysis/expert.json` → 该
用例当场红并列出该文件；`shasum -a 256` 逐字节还原并复核。

### ⑳ 三条「刻意如此」的用户可见文字，逐条记下来（今天只活在对话里）

评审逐条核实**全部属实**，但一条都没被写下来，下一个人看不出它们是有意的：

1. **宿主三处只给裸 id / 包名**（`topos-host/src/capability-rpc.ts` 的
   `CAPABILITY_NOT_FOUND` / `CAPABILITY_PINNED` / `CAPABILITY_LOCKED`：
   `名为 ${id} 的能力`、`${block.packageName} 是必备能力`）。
   **刻意如此，理由**：这三条的触发条件是「界面与宿主版本对不上」或
   「环境变量锁着」——用户此刻手里那份正式名称表（`capability-commands.ts` 的
   `LABELS`）恰恰就是可能对不上的那一份。把裸 id 换成一个**可能是错的**中文名，
   排障的人就再也定位不到是哪一块。**代价**：这三句话不符合
   `rules/user-facing-copy.md` 的第一条禁令，而规则文件里没有这条例外。
2. **14 条协议层校验消息刻意不做三段式**（`topos-host/src/json-rpc.ts` 全部 8 条 +
   `control.ts` 5 条 + `library-rpc.ts` 1 条，形如「`decision` 非法。」
   「JSON-RPC 方法名非法。」）。**刻意如此，理由**：它们的读者不是用户，是**界面代码**
   ——能触发它们的只有一个写错了的调用方，正常用户在任何操作下都到不了。给它们编一个
   「接下来做什么」，等于给用户一个他做不到的动作。**代价**：`rules/user-facing-copy.md`
   把「宿主抛给界面的错误」整个划进了适用范围，这 14 条在字面上违规。
   **要么在规则里写下这条例外，要么改它们——今天两样都没做。**
3. **能力卡片直接显示 `@topos/plugin-work` 这样的包名**（`topos-app/src/CapabilityPane.tsx`
   的 `styles.id` 那一行，与正式名称并排）。**刻意如此，理由**：它是给排障用的第二行
   小字，正式名称在它上面那一行（`capabilityBlockLabelOf`）。**代价**：一个第一次打开
   产品的企业用户会读到一个 npm 包名，而它对他毫无意义。

### ㉑ 补接线那一刀留下的四条（本轮最后一批，逐条实测过）

这四条来自「把没接的那几段线补上」那一刀的收尾报告。当时 `tasks.md` 正被并行改动
占着，没能当场落盘，补记在这里。

1. **`team.select` 这条控制面方法全仓零调用者。** 界面上「这一段带着谁」合并成一份
   真相之后（`useSummon` 是唯一持有者，`use-team-picker` 退化成只喂 `/` 的清单），
   选团队那条路改走 `summon.select`。宿主**仍然暴露** `team.select`，为旧客户端保留。
   **撤不撤是协议面的决定，不在这一刀里**——协议 v1 已冻结，撤一条方法要抬主版本。
   合并的三条依据（都对着实物核过）：`team-rpc.ts` 的 `team.select` 内部就是
   `applySummon(workspace, sessionId, { kind: 'team', id })`，两条路本来就落同一个字段；
   `run-wiring.ts` 的 `teamRuntimeOf` 直接拿 `summon.ref.id` 当团队名开黑板，
   **`summoned.id` 就是黑板的键**；`assertSummonable` 的校验面覆盖 `team.list` 能给出的
   全部名字（两者都过 `teamSourceOf`），顺带还接上了 `assertSummonCapable`——而
   `team.select` 那条路上，用户得到的是一个召集不起来也不解释的团队。

2. **`summonInNewTask` 的半完成状态只钉住、没收拾。** 召唤被拒时（能力块关着、或包在
   两次之间被卸）留下的是「一条空会话 + 已经填好的开场白 + 一句错误 + **没有芯片**」，
   用户此刻按发送，跑的是宿主的缺省人格，而他刚点的是「召唤某位专家」。
   **三样残留都有用例钉住了**，但没有回滚。**理由**：收拾要求「召唤落不下去」这个异步
   失败回到发起处，而 `onSummon` 按设计就是发射后不管的——它得能在会话还没建出来时
   先记下选择（`use-summon.ts` 那套待落项纪律是三次实测换来的）。改成可等待会把那套
   纪律整个翻掉。**没有芯片这一点是对的**：挂一枚指向没带上的专家，才是那句零报错的谎。

3. **`useDormantSkills` 的失败往 `onError` 抛。** 老 sidecar（不认 `skill.dormant`）
   每次打开技能页会多一条错误提示。**不单独治**：同一轮落地的 `summon.list` 它同样不认，
   那台机器上这批功能整体已经不可用——这不是这一条独有的降级。

4. **`AgentConfig.promptOverrides` 与 `ExpertPackageRoster.persona` 都是零产线消费者。**
   产线取的是 `roster.lead`，覆盖由 core 在 `composition/agent.ts` 自己 `personaOverrideOf`
   算出来。**一条覆盖机制留了两个入口，产线只用其中一个**，另一个只有用例在读。
   这是口子 ① 那张表在第 8、9 步落地之后复核出来的——**当初记的「`roster.persona`
   零调用者」并没有被这一刀推翻，被推翻的只有 `skillsFollowingSummon` 那一半**。
   该删还是该找到用处，**本轮没定裁决**。

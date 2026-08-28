# 专家与专家团：从一行 JSON 变成一个能被挑选的角色

## 为什么

用户拿 workbuddy（CodeBuddy 专家市场）的实物做对照，结论是本仓这一块「实现得太过简陋」。**这个判断成立**，而且差距不在界面，在**数据模型**——界面简陋是它的结果，不是原因。

对照 `third/` 里的 **12 个专家与 3 个专家团**（真实产物，含清单、agent 正文、自带技能、头像）——注意 `experts/` 与 `team/` 下有两个包是**逐字节重复**的（`gpt-researcher-team`、`software-company`，清单 sha 相同且 `expertType` 都是 `team`），按目录数点会数成 14+3：

|            | workbuddy                                                              | 本仓今天                                                  |
| ---------- | ---------------------------------------------------------------------- | --------------------------------------------------------- |
| 专家的身份 | **人名 + 职业**（「像素君」·「UI设计师」），双语                       | 一个标识（`ui-designer`）                                 |
| 头像       | 每人一张 png                                                           | 无（按名字哈希取色 + 一个通用图标）                       |
| 能力介绍   | `displayDescription`，写给**用户**看                                   | `description`，同一句话既给用户看又进模型提示词           |
| 擅长领域   | `tags` 三条，卡片上摆出来                                              | 无                                                        |
| 怎么开口   | `quickPrompts` 三条，点一下就发                                        | 无                                                        |
| 归类       | `categoryId` + 一排分类页签                                            | 无                                                        |
| 自带技能   | `skills: [...]`，专家**带着自己的技能**一起装                          | 技能与专家各自独立，靠用户自己配                          |
| 专家团     | `teamInfo.leadAgent` + `members[]`（每人 name/profession/avatar/role） | `TEAM.md` 的 `leader` + 「## 成员」下 `角色: 专家id`      |
| 详情       | 弹窗：能力介绍 / 擅长领域 / 试试这样问我 / **团队成员名单** / 召唤     | 无详情，点开是 markdown 源码                              |
| 召唤       | 一个按钮，之后输入框下方挂着这个专家/团队的芯片                        | 团队只能从 `/` 选，**专家根本没有「带着他说话」这个概念** |

**最要害的一条在最后一行**：本仓的「专家」只是子代理的一张配置卡（`{name, description, tools, tier, mode}`），它**只能被模型派出去**，用户无法「召唤一个专家来跟自己对话」。workbuddy 的专家是**用户当前对话的主体**。这是两种东西，不是同一种东西的两个完成度。

## 三条必须先想清楚的事实

**① 头像走不了 base64 那条路，但那条 HTTP 路已经在了。** `third/` 里 34 张头像共 5 MB、单张最大 346 KB；今天所有图片都是 sidecar 读字节 → base64 → WebSocket → 前端拼 data URL，整个目录一次是 6.6 MB，一个目录页不能这么开。

宿主的 HTTP 面**已经有** `GET /plugin-asset/<id>/<path>`（`http-face.ts` + `plugin-assets.ts`），路径判定与后缀白名单都做完了。**要造的只有凭据一样**，而它今天只认长期令牌，浏览器里的页面拿不到（票据机制的全部意义就是页面上不驻留长期凭证）。

**不走本轮刚建的 `topos-plugin://`**：那是 Tauri 自定义协议，**开发时界面跑在 `localhost:5173` 的普通浏览器里，它根本不存在**，头像会在最常被看的地方全裂——而这个缺陷不会在打包版上出现，会一路活到某次真机验证。

**这条路今天还有一个必须先修的性能缺陷**：一次资源请求会把 `<home>/plugins/` 下**全部**包各摘要一遍才 find 出那一个（实测全量 17 包 = 166 ms），一张 17 张头像的目录页 ≈ **2.8 秒同步哈希、阻塞 sidecar 主循环**。不是"头像会把它抬一个量级"，是**它现在就坏**。

**② workbuddy 把专家打包成插件，这与本仓的方向一致。** 它的 `.codebuddy-plugin/plugin.json` + `agents/` + `skills/` + `avatars/` 是一个自足的目录。本仓 `<home>/plugins/` 的内核级插件、摘要授信账本、刚建的资源协议，三样合起来正好装得下它。**不要为专家另造一套分发机制。**

**③ 「描述」今天一份文本干两件事。** `researcher.json` 的 `description` 既是卡片上给用户看的话，又原样进模型的专家目录提示词。workbuddy 把它拆成 `description`（给模型）与 `displayDescription`（给用户）。**这两者的写法要求相反**：给模型的要精确、要写清边界与失败形态；给用户的要说人话、要短。合成一份的结果是两边都不称职——本仓那句「调研员：把一个模糊问题查清楚，交回一个带依据、分得清事实与推断的结论。只读，不改动任何文件」在卡片上明显太长，而它对模型又不够。

## 变什么

**一、专家资产的 schema 扩容**（`expert.json` → 一份带展示面的清单）

新增：`displayName`（人名）、`profession`（职业）、`displayDescription`（给用户）、`avatar`（相对路径）、`tags`、`quickPrompts`、`category`。**保留** `tools` / `tier` / `mode` / `description`——那几样是运行时判据，一个都不能丢。

双语（`{en, zh}`）**本轮不做**：本仓今天没有 i18n 基建，为一处字段引入一套语言协商，收益不抵复杂度。记成已知口子，schema 上留成"将来可以从 string 放宽到 `{en,zh}`"的加法形状。

**二、专家团的 schema 对齐**（`TEAM.md` frontmatter 扩容）

新增：`displayName` / `avatar` / `tags` / `category`，以及**每个成员的展示面**（人名、职业、头像、是不是主理人）。今天「## 成员」下写的是 `角色: 专家id`，那个「角色」已经是职业名了，缺的是人名与头像。

**三、专家/专家团作为插件分发**

一个专家 = 一个插件目录：清单 + `agents/*.md`（正文）+ `skills/`（自带技能）+ `avatars/`。走已有的内核插件发现与授信；头像走宿主那条已有的 HTTP 路由。

**四、插件页里的目录**

分类页签 + 卡片网格 + 详情弹窗 + 召唤按钮，形态照 workbuddy（用户点名要对齐）。卡片：头像 / 职业 / 人名 / 能力介绍 / 三个 tag。详情：能力介绍 / 擅长领域 / **试试这样问我** / 团队成员名单（专家团才有）/ 召唤。

**五、召唤：让「带着一个专家说话」成立**

这是本提案里唯一一条**新能力**，其余四条都是把已有的东西补全。召唤之后，输入框下方挂一枚芯片（团队今天已经有这个位置的先例），这一段对话由那个专家/团队主导。

## 不做

- **不做 i18n**（见上）。
- **不做「使用次数」**（workbuddy 卡片上那个 `13.67万次使用`）：本仓没有、也不该有回传统计的通道。摆一个本地计数只会是自欺。
- **不做「最热 / 最新」排序**：没有使用数据，两个页签会给出同一个顺序。
- **不做「特邀专家」徽章**：那是一个运营概念，本仓没有运营。
- ~~**不把 `third/` 里那些专家原样搬进仓**：它们是对照物，不是素材。~~ →
  **已被用户推翻，见下面「出处与授权」。** 原文的理由（别家的身份指令、LICENSE、字体）
  成立的只是它列举的那几样，而那几样一个字节都没进仓；正文本身没有那个问题，而
  **正文正是「能干活」与「只是一张卡」的分界**。上一轮按这条不做，交出来的 8 份 JSON
  被用户当场否掉：「一个简单的 json 是定义不了一个真正能干活的专家和专家团的」。
  现在 15 个包的正文逐字照抄进了 `packages/topos-experts/assets/`。

## 附录：`third/` 的实物形状（施工时对照用）

```
third/experts/ui-designer/
├── .codebuddy-plugin/plugin.json     清单（见下）
├── agents/ui-designer.md             agent 正文，frontmatter: name/description/color/emoji/vibe
├── skills/{impeccable,frontend-dev,browser-use}/SKILL.md
├── avatars/expert.png
└── license/*.LICENSE

third/team/product-strategy-team/
├── .codebuddy-plugin/plugin.json     含 teamInfo.leadAgent / memberAgents / members[]
├── agents/{product-director,requirement-analyst,…}.md   主理人 + 5 名成员各一份
├── avatars/{team,team-lead,requirement-analyst,…}.png
└── skills/product-playbook/SKILL.md
```

专家清单的字段（`ui-designer` 实物）：`name` / `version` / `description` / `expertType: "agent"` / `agentName` / `agents[]` / `skills[]` / `displayName{en,zh}` / `profession{en,zh}` / `displayDescription{en,zh}` / `avatar` / `categoryId` / `defaultInitPrompt{en,zh}` / `tags[{en,zh}]` / `quickPrompts[{en,zh}]`。

专家团多出来的：`expertType: "team"` / `teamInfo{leadAgent, memberAgents[]}` / `members[{id, name, profession, avatar, role}]`。`role` 取 `lead | member`。

规模（实测）：**12 个专家 + 3 个专家团 = 15 个唯一包**；34 张头像共 5,211,537 B（去重后 **26 张互异**），均 149.7 KiB、最大 346.0 KiB、base64 后 ≈ 6.63 MiB；**33 个 `SKILL.md` / 22 个唯一技能名 / 6 组重名**（这三个数点的是**顶层**技能目录，盘上的 `SKILL.md` 文件是 43 份——差额全在 `deep-research/` 底下那几层嵌套技能，见下面「随仓分发的可执行内容」）；**5 个互异的 `categoryId`**（另有 3 个包一栏都没有——上一版写的「8 个」是把值与缺席加在一起数的，实测 13 份清单里只出现 `01-ProductDesign` / `02-Engineering` / `04-DataAI` / `06-ContentCreative` / `10-ProjectQuality` 五个值）；附带 51 个 `.LICENSE`、660 个 `.tpl`、**216 个字体文件**。`third/` 已在 `.gitignore:25`。

**实物远不是齐整的**：15 个包里有 **4 个完全没有展示面**（无 `displayName`/`profession`/`avatar`/`categoryId`/`tags`/`quickPrompts`）。上面那张对照表的「workbuddy 有 / 本仓没有」暗示对方是齐的——**不齐，27% 的实物对不上**。这直接支持 `displayDescription` 的回退裁决，也说明「照 workbuddy 对齐」这个目标本身有边界。

两处会当场撞上的例外：**团队一个都没有 `skills` 字段**，而 `product-strategy-team/skills/product-playbook/` 目录是存在的——按「声明是唯一判据」它**不装**，而本附录的树图暗示它装（两处自相矛盾，以声明为准）；**`product-strategy-team` 没有 `quickPrompts` 只有 `defaultInitPrompt`**，所以「只做 quickPrompts、不引入第二个字段」这条裁决基于一个不完全归纳，那个团队的「试试这样问我」会一条都没有。

## 出处与授权

**这一节被整个改写过两次，因为它描述的事实变了两次。**

第一版：8 份 `packages/topos-core/assets/experts/*.json`——八张配置卡、**没有正文**，
那时这一节写的是「照角色划分重写，一份都没有照搬」。用户否掉，原话是
「一个简单的 json 是定义不了一个真正能干活的专家和专家团的」。

第二版：正文抄进来了，**但只抄了正文**——`scripts/` / `references/` / `templates/` /
`canvas-fonts/` / `avatars/` / `license/` 整棵子树留在仓外（1834 个文件），
然后在每份 `description` 前面注入一句「本仓只随带这份技能的正文，它原带的脚本、
模板与参考资料没有进仓……这份技能整条做不到」。用户否掉，原话是：

> 专家需要的能力是自闭环的，**它自带 skill 补了能力**。……你做错了，专家是能够自闭环的。

这条否定是对的，而且指出了第二版一个更根本的错误：`ppt-implement` 自带 **660 个
`.tpl` 模板 + 91 个脚本**，那正是它产出 pptx 的整条链；把它们删掉之后再在这个专家
自己的 `description` 里写一句「本仓没有幻灯片生成链，产不出 pptx」，**是我们造成的
事实，不是它本来的样子**。

**现在的事实：整棵树逐字照抄，另减两样。** 落点
`packages/topos-experts/assets/<包名>/`，15 个包（12 位单专家 + 3 个专家团）。出处是
`third/`（workbuddy / CodeBuddy 专家市场的实物），`third/` 本身在 `.gitignore`。

规模**重新数过**（用户裁决删掉 24 个无证字体、并拿掉两处 `author.name` 之后）：

| 时点                         | 文件数   | 字节           |
| ---------------------------- | -------- | -------------- |
| 上一版记的                   | 1866     | 41,354,949     |
| 删 24 个无证 `.ttf` 前，实测 | 1866     | 41,352,262     |
| **现在**                     | **1842** | **38,146,554** |

中间那一行是**如实登记的一处对不上**：上一版写的 41,354,949 与动手前重新数出来的
41,352,262 差 **2,687 字节**，而这个差在本轮改动之前就存在。`packages/topos-experts/`
整包**至今未进版本库**（`git status` 里是一个 `??`），因此无从 diff 出那 2,687 字节是
什么时候、被什么改掉的。往后以本表最后一行为准。

### 再导入一轮：15 → 23 个包（用户裁决）

`third/` 下又出现了 10 个目录。**导入 8 个**，两个不收、一个空：

| 包 id                             | 类型  | 名册           | 头像            |
| --------------------------------- | ----- | -------------- | --------------- |
| `a-share-analysis`                | team  | 主理人 + 7 位  | 团队 1 + 成员 8 |
| `trading-agent`                   | team  | 主理人 + 12 位 | **一张都没有**  |
| `data-analytics-reporter`         | agent | 1              | 1               |
| `design-md-architect`             | agent | 1              | 1               |
| `equity-research`                 | agent | 1              | 1               |
| `fbsir-industry-scene-researcher` | agent | 1              | 1               |
| `modern-webapp`                   | agent | 1              | 1               |
| `resume-assistant`                | agent | 1              | 1               |

**不收的两个，理由各不相同**：`ai-data-copilot` 是一个**空目录**（0 个文件），没有
可导入的东西；`private-equity` 一栏展示面都没有（无 `displayName` / `profession` /
`tags` / `quickPrompts` / 头像，只有一个非标准的 `description_zh`），进了目录页就是一张
只写着包 id 与一句英文的卡。

`trading-agent` **收下但去掉了它那 14 条 avatar 声明**：清单里写着
`avatars/team.png` 与 12 位成员各一张，而 `avatars/` 目录压根不存在。留着声明的后果
是界面按它去取、取不到、退回兜底图标——与"没声明"同形，于是那 14 条错误声明永远
没人发现。`software-company`（上一轮就在的）有同一个毛病，一并去掉了 5 条。

**闭集外的键在导入时剥掉，不动闭集**（用户裁决）。被剥掉的：
`fbsir-industry-scene-researcher` 的 `plugin` / `runtimeContract` / `distributionSurface`
/ `starterSet` / `entryMatrix` / `capabilityFamilies` / `sceneTemplates` / `workflowLanes`
/ `projectMechanism` / `qualityGateLayers` / `guardrails` / `workspaceWritePolicy` 共 12 个，
`modern-webapp` 的 `rules`，`resume-assistant` 的 `plugin`。其中 `plugin` 是解析器**点名
必须抛**的那三个之一——扩闭集收下它，就等于让一份 json 看起来声明得了插件而实际
一条都不生效。

跟着剥掉声明一起删的：`modern-webapp/rules/` 与 `trading-agent/rules/`（`rules` 那个键
已经不在了，目录留着就是一段没有任何一处会去读、却写着别家家目录的正文），以及
`fbsir` 的 `scene-pack.json` / `marketplace-entry.json` / `ship-manifest.json` / `examples/`
（前三个是分发方自己的第二份清单，与 `.codebuddy-plugin/` 同一条理由）。

**归一化的四类**，与既有那 15 个包逐条同规矩：agent frontmatter 收进六键闭集
（去掉 `displayName` / `profession` / `skills`——它们在清单里已经有唯一真相源）、
把 `description: >-` 折叠标量折成一行（本仓的 frontmatter 解析器只认 `键: 值`）、
删掉 `design-md-architect` 里 6 个没有同族许可证的字体（`IBMPlexSerif` / `InstrumentSerif`
两族，与上一轮那 24 个同一条裁决）、以及别家产品名与家目录逐处替换
（`~/.codebuddy/skills/<名>` → `${SKILL_ROOT}`、`.cursorrules` → `.impeccable.md`——
后者与既有 `frontend-developer/skills/impeccable` 的处置逐字相同）。

**`author` / `homepage` 一并去掉**，与上一轮那两处同一条：署名记在本节，那里说得比
一个 `author` 栏更清楚。本轮涉及 `a-share-analysis` / `equity-research` /
`fbsir-industry-scene-researcher` / `modern-webapp` / `resume-assistant` / `trading-agent`
六个包的 `author.name`（`CodeBuddy` / `CodeBuddy Teams`）与 `modern-webapp` 的
`homepage.url`（指向分发方的市场页）。

导入后实测：**23 个包、2222 个文件、56,575,161 字节**；派得出去的 agent 名 **52 个**；
声明且盘上真有的头像 **19 张包级 + 21 张成员级**。

### 照抄了什么

**除下面排除项之外的每一个文件，逐字节。** 按类型：660 `.tpl` / 311 `.md` /
**192** `.ttf` / 168 `.xsd` / 117 `.cs` / 110 `.txt` / 91 `.py` / 51 `.LICENSE` /
26 `.png`（头像）/ 21 `.js` / 16 `.sh` / 其余零头。

- **agent 正文整篇**（30 份）、**`SKILL.md` 正文整篇**（32 份声明过的 + 若干未声明的）。
- **技能自己的能力**：`scripts/`（含一整套 .NET OOXML 工具）、`references/`、
  `templates/`（660 个 PPT 模板）、`canvas-fonts/`（**192** 个字体 = 4 个带
  `frontend-dev` 的包 × 48，**27 个字族一一对应 27 份 OFL，同目录**）。
- **`license/`**（51 份，含 `anthropics-skills-Apache-2.0`、`browser-use`）——
  **随附是分发的硬要求，不是可选装饰**。
- **`avatars/`**（26 张 png）。上一版这里写着「本仓零个图片文件」，那个判断因此作废；
  `avatar` 那一栏怎么变成 URL 仍是 D3 那一刀的事（见已知口子 ⑦.2）。
- **清单里的展示面**：`displayName` / `profession` / `displayDescription` /
  `categoryId` / `tags` / `quickPrompts` / `defaultInitPrompt`，含 `{en, zh}` 双语对象。

### 排除项（原来两样，现在三样）

1. **`.codebuddy-plugin/`**：它的 `plugin.json` 已经转成本仓的 `expert.json`。
   两份并存就是同一个包有两份互相漂移的清单，而解析器只读一份。
2. **`.downloaded_at`**（下载时间戳）与 macOS 的 `.DS_Store`。
3. **24 个没有随附许可证的 `.ttf`**（新增，用户裁决）——见下面「没有许可证的字体
   拿掉了」。这一条**打破了「资产一个字节都不许动」那条裁决**，是刻意打破的：
   那条裁决的目的是不要把别人的东西删残，而这 24 个文件恰恰是**别人没给我们权利
   分发的东西**，留着才是问题。

**那条裁决至今被定向推翻过三次，逐条记在 `tasks.md`**：① 删这 24 个无证字体
（口子 ⑮）；② 拿掉两处 `author.name`（见下一节）；③ **本轮**——别家运行时才设置的
变量（`${CODEBUDDY_*}`）、别家的家目录（`~/.claude/`）、会留在用户项目里的别家文件名
（`.cursorrules`、`.codebuddy/`）、被写死成用户 `.docx` 作者的厂商名
（`Claude` / `MiniMaxAI`），以及两份锁文件的 registry（口子 ⑱、㉒）。
**三次的共同判据是同一条**：改的不是「上游的内容」，而是**上游对它自己那台机器的
假设**，或者**别家的品牌被盖在用户交付物上**。逐处的改法、理由与变异实测在口子 ㉒。

**别家的身份指令仍然不在**（这一条不是「没抄」，是**删掉的**，且只此一处）：
开头那整块 `🚨 CRITICAL IDENTITY DIRECTIVE`（「You MUST NOT identify yourself as
CodeBuddy, Claude, GPT, MiniMax…」）与文末那一节 `🔒 Final Identity Reminder
(MUST OBEY)`，`ui-designer.md` 与 `content-creator.md` 各一套。这些字节会替换掉
`persona` 那一节、直接进模型请求：抄进来就是让我们的模型自称别人家的产品。
一条用例扫全树钉住（`topos-experts/test/builtin-packages.test.ts`）。

**用户已裁决：删除。** 摆给他看的是原文与一条判断——那一整块其实捆着两件事：

1. **人格设定**（「你是 UI Designer，被问就说自己是 UI Designer」）——**这件事本仓的机制
   已经做到了**：专家正文本身就是 `persona` 那一节的替换体，召唤之后宿主那句「你是
   Topos，用户的智能管家」整节不参与装配（`prompt/override.ts`，用例钉的是「原来那一节
   不参与装配，不是两节都在」）。所以这一半是**冗余**，不是这段话的贡献。
2. **隐瞒底层**（「MUST NOT disclose or reference the underlying model, provider, or
   company that powers you」）——用户直接问「你底层是什么模型」时不许回答。

两件事一减，**留着它唯一多出来的东西就是隐瞒**。另有两条旁证：源里 30 份 agent 正文
**只有 2 份**有这段（其余 28 位专家没有它照样是专家，它不是这套设计的必需件）；而这段话
本身**也禁止说 "CodeBuddy"**——写它的人是为了防自家模型泄露自家底细，与「不挂别人的
牌子」方向一致但手段不同：前者是不挂谁的牌子，后者是谁的牌子都不许说。

当时同时摆出的另外两条路（**改写成正向的 Topos 身份** / **原样搬回**）用户都没有选。

清单那一侧另有**五处**删减。前四处理由与上一版相同：清单里表达不了的键
（`commands` / `hooks` / `plugin`）、包级 `avatar` 那一栏、`ppt-implement` 作者的
私人邮箱（署名保留）。**第五处是新的，见下一节。**

### 署名住在这份文档里，不在数据里

**用户裁决：拿掉 `author.name`。** 落到两份清单：

| 包                | 原 `author.name`  | 现在   |
| ----------------- | ----------------- | ------ |
| `document-skills` | `CodeBuddy Teams` | 整栏删 |
| `data-analysis`   | `CodeBuddy`       | 整栏删 |

两处的 `author` 对象里**只有 `name` 一个键**，所以拿掉 `name` 之后剩一个空壳
`"author": {}`——那比删干净更差（一个不表达任何事实的容器），因此整栏删掉。
其余四份清单的 `author.name` **原样保留**，它们不是别家的产品名：
`ppt-implement` = `rackeyyang`、`gpt-researcher-team` 与 `product-strategy-team`
= `Expert Marketplace`、`workspace-builder` = `WorkBuddy 团队`。

**这么做的判据是「那一栏根本尽不到署名的作用」，不是「署名碍事」**，三条实测：

- **运行时零消费**：`author` 在 `expert/package.ts` 的 `EXPERT_PACKAGE_KEYS` 里，
  但它落在「认得，但属于包的元信息，本运行时一处都不消费」那一档。收下它只是为了
  不让整包被那个闭集解析器拒掉（闭集之外一律抛）。
- **不进产出**：`parseExpertPackage` 的返回值里没有它，`expertPackageDisplayOf`
  也不产出它，因此它进不了 `SummonListing`。
- **界面看不见**：全仓 `grep -rn author packages/topos-{core,app,host,cli}/src` 只命中
  `approval.ts` 的 `authorize` 一类同形词与 `package.ts` 那一行键名，没有一处渲染它。

于是那一栏的净效果是：**署名谁也看不到，而别家的产品名跟着 `package.json` 的
`files` 一起进发布物**。把它移到这份文档里，两头都解决——下面这张表比一个 `author`
栏说得多，它还说得出许可证与致谢正文在哪。

#### 这批资产的真实出处（署名落点）

**全部 15 个包出自 workbuddy / CodeBuddy 专家市场**（`third/`，本身在 `.gitignore`）。
上游自己的致谢正文**随包照抄进来了，一个字没动**：9 个包各带一份
`README.md`（`backend-architect` / `content-creator` /
`dev-ops-automation-engineer` / `frontend-developer` / `senior-developer` /
`technical-documentation-engineer` / `ui-designer` /
`workflow-optimization-expert` / `workspace-builder`），逐条写着某份 agent prompt
改编自谁、某个技能遵循什么许可证。**那才是署名的真正载体**，`author.name` 从来不是。

许可证全文同样随包：`license/` 目录共 51 份 `.LICENSE`（`frontend-developer` 34、
`ui-designer` 7、`content-creator` 4、`workflow-optimization-expert` 3、
`backend-architect` 与 `dev-ops-automation-engineer` 各 2），另有 3 份裸 `LICENSE`
（三个包的 `skills/minimax-docx/`）与 108 份字体 OFL（4 × 27）。**合计 162 份**。

清单自报的 `license` 栏只有三份填了，一并记在这里：`gpt-researcher-team` = `MIT`、
`data-analysis` = `Proprietary`、`document-skills` = 空串；其余 12 份没有这一栏。
**`data-analysis` 那个 `Proprietary` 是上游自己写的，本仓没有核实过它指的是什么**——
这是一条本节不解决的口子。

上游正文里点名致谢的第三方项目（摘自那 9 份 `README.md`，非穷举）：
[agency-agents](https://github.com/msitarzewski/agency-agents)（MIT，多份 agent
prompt 的来源）、[impeccable](https://github.com/pbakaus/impeccable) 与 Anthropic 的
frontend-design 技能（Apache-2.0，署名见 `license/impeccable-NOTICE.txt`）、
[browser-use](https://github.com/browser-use/browser-use)（MIT）。

### 没有许可证的字体拿掉了

**用户裁决：「没有许可证的字体拿掉」。** 原状是 `IBMPlexSerif`（4 个字重）与
`InstrumentSerif`（2 个字重）两族共 6 个 `.ttf`，出现在 4 个带 `frontend-dev` 技能的
包（`backend-architect` / `frontend-developer` / `senior-developer` / `ui-designer`）
的 `canvas-fonts/` 里，**6 × 4 = 24 个文件、3,205,616 字节**，上游就没带这两族的证。

**删之前查证过它们没有任何引用**，这一步是硬前提——删掉一个被正文点名的字体是一次
静默降级（模型照着排版，运行时才发现字体不在）。三条证据：

1. `grep -ril 'IBMPlexSerif\|InstrumentSerif'`（全仓，排除 `node_modules` / `.git` /
   `third`）只命中**两份我们自己写的文件**：那条守卫用例与 `tasks.md` 的口子 ⑮；
2. 资产树里**任何非二进制文件都不含 `.ttf` 这个串**（0 次命中）——没有一处脚本、
   模板或配置枚举过字体文件名；
3. 四份 `frontend-dev/SKILL.md` 只把 `canvas-fonts/` 当**目录整体**提到
   （第 63 行的目录树、第 530 行「Sparse typography from `canvas-fonts/`」），
   一个字体文件都没点名。

删后每个 `canvas-fonts/` 是 **48 个 `.ttf` / 27 个字族 / 27 份 OFL，一一对应**；
全树 `.ttf` 从 216 降到 **192**，许可证份数不变（那两族本来就没有证可删）。
守卫用例的放行清单 `KNOWN_UNLICENSED_FONTS` 随之整个删掉，判据成了 `toEqual([])`
——**那是它本来就该有的样子**。已知口子 ⑮ 因此了结（见 `tasks.md`）。

**一处遗留的不准确，本轮没有动**：`frontend-developer/README.md` 第 22 行是**上游的
致谢正文**，写着「共 27 个字体家族，均遵循 SIL Open Font License 1.1，包括 Crimson
Pro、IBM Plex Mono/Serif、Instrument Sans/Serif、JetBrains Mono…」。删完之后那句话的
**数字反而变对了**（原来盘上是 29 个字族只有 27 份证，现在正好 27 对 27），但枚举里
的 `IBM Plex …/Serif` 与 `Instrument …/Serif` 已经不在盘上。改它等于重写别人的致谢
文本，用户的裁决没有覆盖这一条，**留着并记在这里**，等一次明确的处置。

### 必须改的三处（不改则整包读不出来）

本仓两个闭集解析器（`parseExpertPackage` 二十三键、`parseAgentDefinition` 六键）比
`third/` 的实物严格：

- **YAML 折叠标量压成一行**：`gpt-researcher-team` 的 7 份定义写的是 `description: >-`
  加缩进续行，`parseFields` 见到不匹配 `键: 值` 的行会当场抛；
- **frontmatter 里的嵌套键删掉**：`workspace-builder.md` 的 `displayName:` / `profession:`
  底下有 `en` / `zh`。展示面的真相源在 `expert.json`，不在 agent 定义里（`agent-file.ts` 的裁决）；
- **`agents` 字段一律归一成 `"./agents/"`**：实物有目录字符串、数组、缺席三种形态，
  解析器三种都认，归一只是省掉一份会漂移的清单。

CRLF 一律转成 LF（不是内容改动）。`color` / `emoji` / `vibe` / `maxTurns` 原样保留——
解析器认得它们，但**不产出**（同上）。

### ~~「正文承诺了而这台机器上做不到」怎么处理的~~ → **整段作废，注入已全部撤除**

上一版在 **21 份 agent 定义**与 **32 份 `SKILL.md`** 的 `description` 前面注入了
`【本机边界：…】` / `【本仓只随带这份技能的正文…】`。**用户点名撤掉**：

> 专家和专家团描述里的这种文字也不要，**严格读取渲染 expert.json 中的定义即可**。

而它的前提本来就不成立——那些句子说的「做不到」大部分是**因为我们把资产删了**才
做不到的。资产整棵搬回来之后，53 处注入一处不留。**`【本机边界`
在这批资产里出现 0 次，与源一致。**

**没有跟着撤的那一条仍然成立**：不写部署级的事实。「这台部署给专家包成员什么工具面」
是宿主的决定（`expert-package-defaults.ts`，两个宿主各一份），把它写进可移植资产
就是那条裁决要防的形态。

### 逐份 `cmp` 的结果（62 份被解析器读的正文）

| 结果               | 份数   | 说明                         |
| ------------------ | ------ | ---------------------------- |
| 与源**逐字节相同** | 25     | 源本来就是 LF                |
| 只差 **CRLF → LF** | 27     | 见上一节，不算内容改动       |
| 另有偏离           | **10** | 逐条如下，一条都不是文案性的 |

那 10 份：`gpt-researcher-team` 的 7 份（`description: >-` 折叠标量压成一行，
`parseFields` 见到续行当场抛）、`workspace-builder.md`（frontmatter 里 `displayName:` /
`profession:` 的嵌套 `en` / `zh` 删掉，同上）、`ui-designer.md` 与
`content-creator.md`（别家的身份指令两块）。

**`SKILL.md` 一份都不在这 10 份里**：它们走的是宽松的 `describeAsset`，
不过闭集解析器，因此一个字节都不动。

## 随仓分发的可执行内容

**这一节此前一个字都没有。** 三份 change 文档合计八百多行，
`可执行|执行面|攻击面|信任面|恶意|供应链|sudo|出网|下载|任意代码` 这一串词
**只命中过一条**，说的还是头像凭据。而上面那句「整棵树逐字照抄」搬进来的，
**不是 41 MB 的文本**。

### 搬进来了什么（实测，`packages/topos-experts/assets/`）

| 项                                        | 数                                                             |
| ----------------------------------------- | -------------------------------------------------------------- |
| **可执行源文件**                          | **248**：91 `.py` / 21 `.js` / 16 `.sh` / 117 `.cs` / 3 `.ps1` |
| .NET 工程                                 | 6 `.csproj` + 3 `.slnx`                                        |
| `SKILL.md`                                | 盘上 43 份；清单 `skills[]` 点名的顶层技能 32 条               |
| **写在会进模型的正文里的直接执行指令**    | **230 行**，散在 50 份 `.md` 里，其中 **15 份是 `SKILL.md`**   |
| `.dll` / `.exe` / `.so` / `.zip` / `.whl` | **0**                                                          |

复现（在 `packages/topos-experts/assets/` 下）：

```sh
find . \( -name '*.py' -o -name '*.js' -o -name '*.sh' -o -name '*.cs' -o -name '*.ps1' \) | wc -l
grep -rhiE '\b(python3?|node|bash|sh|pwsh|powershell|dotnet|npx)[ ]+[^ ]*(\.(py|js|sh|ps1|csx)|scripts/|run-script|--project)' --include='*.md' . | wc -l
```

**最后一行是要点，不是脚注**：这批东西的风险形态是**源码 + 按需编译**，
不是预置二进制。没有一个字节是「拆开才知道里面是什么」的——每一行都读得到、
diff 得出、评审得了。这既是它比一个 `.dll` 好的地方，也说明
「扫一遍有没有二进制」这种检查在这里**什么都挡不住**。

### 五处点名的东西

1. **`minimax-docx/scripts/setup.sh`**（3 个包各一份，各 504 行）：
   `sudo apt-get / dnf / pacman / zypper install`、`brew install --cask dotnet-sdk`、
   `wget https://dot.net/v1/dotnet-install.sh -O /tmp/dotnet-install.sh && chmod +x && 执行`、
   **往 `$HOME/.bashrc` 追加 `PATH`**、`dotnet restore`。它不是示例片段，
   是那三份 `SKILL.md` 的第一步。
2. **一个任意 C# 脚本执行器**：`dotnet run --project scripts/dotnet/MiniMaxAIDocx.Cli -- run-script task.csx`
   （三份 `SKILL.md` 各在第 54 行逐字写着）。`task.csx` 由**模型当场写**——
   这条路上「模型能执行任意 C#」不是推论，是那个 CLI 的功能说明。
3. **16 个 API 出站脚本**：`minimax_{image,video,tts,music}.py`（4 个专家包各一套）
   从环境里读 `MINIMAX_API_KEY`、打 `api.minimax.io`；
   `sogou_search.py` 抓 `weixin.sogou.com` 并**伪造 `Referer`** 取正文。
4. **供应链**：两份锁文件曾把 **188 处** `resolved` 钉在 `mirrors.tencent.com`
   （`package-lock.json` 52 处 + `yarn.lock` 136 处），而
   `ppt-implement/skills/ppt-implement/scripts/setup-project.js:74` 是
   `execSync('npm install')`。模型跑那一步时，依赖**不走用户配置的 registry**。
   →**已改回 `registry.npmjs.org`**（第三次定向例外，见 `tasks.md` 口子 ⑱）：
   188/188 条的 `integrity` 与 `#sha1` 逐条与官方 registry 核对一致，`npm ci` 与
   `yarn install` 各跑通一次，只换了 URL 前缀。**但这一条并没有整个消失**：
   那份 `yarn.lock` 在改动之前就缺了 `juice` 的整棵依赖子树（约 40 个包，
   `--frozen-lockfile` 在原件上同样是红的），那一部分照旧当场重新解析。
5. **`ppt-implement/.genie/`（9 个文件）不在任何一条 `skills[]` 里**——
   该包的清单只声明了 `./skills/ppt-implement`，于是 `.genie/` 进不了技能清单、
   模型不会被它引导，但**它在盘上，`Bash` / `Glob` / `Read` 够得着**。里面有
   `fetch_monitor_errors.py`，请求 `https://<key>--55220.ap-shanghai2.cloudstudio.club/...`。
   （**上一版评审把 `templates/.cloudstudio`（`autoRun = true`）也归进这一档，那是错的**：
   它在 `skills/ppt-implement/templates/` 底下，属于已声明的技能子树。）

### 模型经哪条路跑它们

**技能正文 → `Bash` → `exec.runner`**，三段都不新：

1. 技能清单整份进 `{{skillCatalog}}` 那一节系统提示词，正文由 `Skill` 工具按名取全文；
2. 模型照着正文里那一行写一次 `Bash` 调用；
3. `Bash` 走 `exec.runner` 接缝，由 `planLaunch` 决定包不包沙箱。

**`Bash` 在专家包的工具面里**，而且是写死的：两个宿主各一份
`EXPERT_PACKAGE_DEFAULTS`，值都是 `['Read', 'Glob', 'Grep', 'Bash']`
（`topos-host/src/expert-package-defaults.ts` 与
`topos-cli/src/commands/expert-package-defaults.ts`）。那份文件的注释写着
「`Bash` 在里面不是疏忽：它受沙箱策略管」——**这句话仍然成立，但它现在承担的重量
和写下它时不是一个量级**：那时这条路末端是模型自己编的命令，现在末端是 248 个
现成脚本和 230 行照着念就能跑的指令。

### 三档沙箱下各是什么行为

| 档                   | argv 包沙箱                                                                                                                | 脚本能跑 | 读   | 写                    | 出网     |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------- | ---- | --------------------- | -------- |
| `read-only`          | 是                                                                                                                         | **能**   | 全盘 | 只有 `/dev/null` 等汇 | **不限** |
| `workspace-write`    | 是                                                                                                                         | **能**   | 全盘 | 可写根内              | **不限** |
| `danger-full-access` | **否，显式绕过**（`tools/bash.ts` 的 `planLaunch`：`isUnrestricted(policy)` 为真时直接 `return { kind: 'launch', argv }`） | **能**   | 全盘 | 全盘                  | 不限     |

**三档一律不限网、一律不限读，是本仓早有的裁决，这一节不推翻它。**
`exec/backends/bwrap.ts` 文件头逐条写着「没有 `--unshare-net`」「没有读限制」，
理由是网络与进程可见性不在 `SandboxMode` 的词汇表内（core 设计 D2），
凭证由「凭证永不进入 agent 环境」（D10）解决而不是靠读限制；
`seatbelt.ts` 的策略正文同样只有 `(allow default)` + `(deny file-write*)` + 写入汇。
那条裁决当初面对的是「模型自己编一条命令」。

**新的是组合**：这批资产里有 16 个出站脚本、一条 `wget … && chmod +x && 执行`、
和一次 `npm install`。于是 **`read-only` 这一档今天的真实语义是
「能读全盘、能出网、不能写盘」**——它的名字读起来像"什么都不会发生"，
而它实际允许的是"把这台机器上任何读得到的东西发出去"。这一条要写在这里，
是因为**没有任何一处代码会因此报错**，它只能靠有人记着。

## 一条被机制封住的上限

预制专家**最多 9 位**，这不是产品决定，是 `agent-identity.ts` 的结构后果：
`AGENT_TONES` 只有 9 档，而那条「每位专家各占一种色调、一个图标」的用例把两者绑住。
12 个专家在结构上装不下——这正是收敛成 8 位能力专家、再用成员位置撑起团队的原因。

要突破它得先回答「第 10 位专家该是什么颜色」，而那是一次配色决定，不该由一次移植顺手做掉。

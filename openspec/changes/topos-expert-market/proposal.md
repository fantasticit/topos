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
- **不把 `third/` 里那些专家原样搬进仓**：它们带着别家的身份指令（`ui-designer.md` 开头那段「你不得自称 CodeBuddy / Claude」）、别家的 LICENSE 与字体文件。**它们是对照物，不是素材**。要内置几个自己的样板，另说。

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

规模（实测）：**12 个专家 + 3 个专家团 = 15 个唯一包**；34 张头像共 5,211,537 B（去重后 **26 张互异**），均 149.7 KiB、最大 346.0 KiB、base64 后 ≈ 6.63 MiB；**33 个 `SKILL.md` / 22 个唯一技能名 / 6 组重名**；8 个 `categoryId`；附带 51 个 `.LICENSE`、660 个 `.tpl`、**216 个字体文件**。`third/` 已在 `.gitignore:25`。

**实物远不是齐整的**：15 个包里有 **4 个完全没有展示面**（无 `displayName`/`profession`/`avatar`/`categoryId`/`tags`/`quickPrompts`）。上面那张对照表的「workbuddy 有 / 本仓没有」暗示对方是齐的——**不齐，27% 的实物对不上**。这直接支持 `displayDescription` 的回退裁决，也说明「照 workbuddy 对齐」这个目标本身有边界。

两处会当场撞上的例外：**团队一个都没有 `skills` 字段**，而 `product-strategy-team/skills/product-playbook/` 目录是存在的——按「声明是唯一判据」它**不装**，而本附录的树图暗示它装（两处自相矛盾，以声明为准）；**`product-strategy-team` 没有 `quickPrompts` 只有 `defaultInitPrompt`**，所以「只做 quickPrompts、不引入第二个字段」这条裁决基于一个不完全归纳，那个团队的「试试这样问我」会一条都没有。

## 出处与授权

本轮的 8 位预制专家与 3 个预制团队，是**照 `third/`（workbuddy / CodeBuddy 专家市场）
的角色划分重写的**，不是移植它的文件。具体到字节：

- **一份都没有照搬。** 12 个单 agent 专家按能力收敛成 8 位，18 个团队角色落进成员展示面
  （**专家是能力，成员是位置**）。
- **`.LICENSE`（51 份，含 `anthropics-skills-Apache-2.0`、`browser-use` 等第三方授权）、
  字体（216 个）、`.tpl`（660 个）、头像（34 张）一个字节都没进仓。**
- **那段身份指令没有进仓**：`third/` 的 agent 正文开头有整块「You MUST NOT identify
  yourself as CodeBuddy, Claude, GPT, MiniMax…」，那是别家产品的自我定位，与本仓无关。

**照抄的是取名这一层**：人名与职业（「产品舵手·方向明」这类中文命名）沿用了 `third/`
的命名风格与具体用词。重写件本身不构成对其代码的使用，但这一层的来源应当写在这里，
**而不是只活在某条 commit message 里**——下一个人要判断"这批名字能不能改、改了会不会
断掉什么"时，读的是这份文件。

`third/` 本身在 `.gitignore`，从未进过版本库。

## 一条被机制封住的上限

预制专家**最多 9 位**，这不是产品决定，是 `agent-identity.ts` 的结构后果：
`AGENT_TONES` 只有 9 档，而那条「每位专家各占一种色调、一个图标」的用例把两者绑住。
12 个专家在结构上装不下——这正是收敛成 8 位能力专家、再用成员位置撑起团队的原因。

要突破它得先回答「第 10 位专家该是什么颜色」，而那是一次配色决定，不该由一次移植顺手做掉。

# 设计：Agent 信息架构重排

## UX 初稿

**版本 v1 · 2026-09-18 · 状态：初稿（待确认）· 设计源：`assets/src/build.mjs`（随仓，可重跑）**

五屏，亮／暗各一份。重跑方式：`node assets/src/build.mjs` 后用 Chrome headless 截图
（命令记在 `tasks.md`）。

### 屏 UX-01　插件页：技能迁入、外部 Agent 迁出

![UX-01 亮](assets/ux-01-plugins-tabs.png)
![UX-01 暗](assets/ux-01-plugins-tabs-dark.png)

### 屏 UX-02　智能体页：Agent / Agent 小队 / 外部 Agent

![UX-02 亮](assets/ux-02-agents-page.png)
![UX-02 暗](assets/ux-02-agents-page-dark.png)

### 屏 UX-03　Agent 小队列表：可编辑与不可编辑

![UX-03 亮](assets/ux-03-team-cards.png)
![UX-03 暗](assets/ux-03-team-cards-dark.png)

### 屏 UX-04　组建 / 编辑 Agent 小队表单

![UX-04 亮](assets/ux-04-team-editor.png)
![UX-04 暗](assets/ux-04-team-editor-dark.png)

### 屏 UX-05　一级导航改动前后

![UX-05 亮](assets/ux-05-sidebar.png)
![UX-05 暗](assets/ux-05-sidebar-dark.png)

### 交互约定

| 项          | 约定                                                                   |
| ----------- | ---------------------------------------------------------------------- |
| 入口        | 「插件」「智能体」两个一级导航；「专家与技能」入口消失                 |
| 旧路由      | `expert-skills` / `workflows` 不留死链，改落「插件」页                 |
| 主动作      | 智能体页两个主按钮：「添加 Agent」「组建 Agent 小队」                  |
| 取消 / 返回 | 小队表单左上角「‹ Agent 小队」与「取消」两条路都退回列表，不落盘       |
| 空态        | 一个 Agent／一个小队都没有时只摆一句话加主按钮，不摆「0 项」           |
| 破坏性      | 删除 Agent／删除小队各一个确认框，写清「既有任务和会话记录不会被删除」 |
| 禁用        | 随应用提供的小队不摆「⋯」；内置 Agent 不摆「⋯」                        |
| 主题        | 颜色全部走 token，亮／暗各出一版初稿                                   |

## D1　只改面向用户的文字，不改内部标识

**裁决：事件与召唤文法里的 `expert` / `team` 一个字不动。**

理由不是省事：那两个标识进了会话日志（`summon.select` 落的是
`{ kind: 'expert' | 'team', id }`），而协议 v1 已冻结、主版本拒收。把标识改成
`agent`，历史会话重放会在逃生舱之外直接失配。**用户看到的一律是「Agent」，
代码里仍然是 `expert`。**

`control/rules/user-facing-copy.md` 的术语表同步登记这两行。

## D2　改名靠机检守，不靠人眼

改名本身写不出红用例：`topos/no-presentation-assertion` 禁止断言文案。
**所以守的是源码，不是渲染结果**——一条扫描式用例，用 TypeScript 的 AST
取出**字符串字面量与 JSX 文本节点**，其中含「专家」即失败。

**取 AST 而不是正则**，是为了把注释排除在外：这个仓库的注释里「专家」出现几百次，
它们讲的是内部概念，一个字都不该动。

**扫描范围是三处界面源码，各自绑在自己那个包的目录常量上**（跨包读别人的目录常量
违反包边界）：

| 包                   | 扫描根         | 用例                                          |
| -------------------- | -------------- | --------------------------------------------- |
| `@topos/app`         | `src/`         | `test/package/user-facing-agent-copy.test.ts` |
| `@topos/ui`          | `src/`         | `test/package/user-facing-agent-copy.test.ts` |
| `@topos/plugin-team` | `src/surface/` | `test/surface/user-facing-agent-copy.test.ts` |

**`@topos/experts` 一条都不扫**：那个包是照抄进来的第三方素材（里面有大量演示文稿
领域的正文），CLAUDE.md 明写它不是运行时。

**`@topos/plugin-team` 只扫 `src/surface/`**：包根下的 `admin-tools.ts` /
`from-package.ts` / `parse.ts` / `serialize.ts` 里的「专家」是**模型面**——工具描述、
`TEAM.md` 的语法错误提示，读者是模型不是用户，而且后两个文件正被另一条分支改着。

## D3　三种「队」合一：区分与可编辑性

合并之后，「Agent 小队」列表同时容纳两支来源：

| 来源       | 判据                                                      | 列表上的标记   | 可编辑         |
| ---------- | --------------------------------------------------------- | -------------- | -------------- |
| 工作区自建 | `SummonCard.source === 'team-md'` 且 `removable === true` | 「工作区」     | ✅ 编辑 / 删除 |
| 随应用提供 | `SummonCard.source === 'package'`                         | 「随应用提供」 | ❌ 不摆「⋯」   |

**判据只有一处**（`CollaborationTeam.removable`），并且**不只靠颜色**：一处是文字标记，
一处是操作入口在不在场（`control/rules/ux-design-principles.md` §2）。

为什么不给 `package` 那一支摆编辑：它的正文住在专家包里，**没有、也不该有一份
`TEAM.md` 形态的原文**（`team-rpc.ts` 的 `readTeam` 注释记着这件事），而宿主的
`team.save` 只写 `<ws>/teams/<name>/TEAM.md`。给它摆一个编辑按钮，点下去要么失败、
要么静默地在工作区里造出一个同名影子——两种都比不摆更糟。

**工作区登记的那一份（`teams?: readonly string[]` / `TeamCatalog`）整个删掉。**
它只参与「这一档出不出现」的判断、从没画出过内容，而它列的目录名正是
`summon.teams` 里 `source === 'team-md'` 那一支的 id——合并后它是同一批东西的
一份更差的副本。

## D4　「项目群聊」删除，它的功能由「Agent 小队」承载

用户裁决：项目群聊无用。删掉之后，**小队卡片的主动作从「打开群聊」改成
「开一个新任务并带上这个小队」**（`onSummonTask({ kind: 'team', id })`）——
那正是群聊唯一真正落地的那条路（它的发送键最终也是交给新任务）。

随之下线的还有群聊自己那一套输入区：`GroupChatView` / `CollaborationComposer` /
`TaskDirectory` / `collaboration-tasks.ts`，以及只被它们消费的
`SurfaceContext.referenceFiles` / `referenceFilesHint` / `onOpenReferenceFiles` /
`composerSendShortcut` 与 app 那侧的 `surface-reference-files.ts`。
**删之前逐条证明零消费者**（证明写在 `tasks.md`）。

## D5　「外部 Agent」怎么跨包摆进智能体页

「智能体」页整屏由 `@topos/plugin-team` 拥有，而「外部 Agent」那套配置面
（`ExternalAgentCenter`）住在 `@topos/app` 里——**插件不许反向引用宿主**。

因此走 `preview.seam` 那条样板：**在 `@topos/ui` 的 `SurfaceContext` 上留一个位置，
提供方由宿主传，缺省一个都不接，不接的结果是明确的降级而不是错误。**

```ts
/** 「外部 Agent」那一档的配置面。**不给即这一档只剩「远程连接」**。 */
readonly externalAgentsSlot?: ReactNode | undefined;
```

命令行宿主不传它，桌面宿主传 `<ExternalAgentCenter port={...} />`。

## D6　三格展示面都落地，文法一个字不改

「能力介绍」（`displayDescription`）与「擅长领域」（`tags`）本来就在
`TEAM_FRONTMATTER_KEYS` 这个闭集里，`serialize.ts` 也早就写得出去；缺的只是表单上
那两格，以及 `TeamDraft` 上那两栏。

「试试这样问我」（`quickPrompts`）原计划只留位置——那一格当时还不在闭集里。
实现期间 `feat/team-quick-prompts` 合入了验收分支（`640819b4` / `503b9481`：闭集加
一格、往返逐字节无损、缺席即缺席、一路通到 `SummonCard.quickPrompts`），于是这条
change **把它一并接上**，表单里三格齐全。

**本 change 一个字都没动文法那一侧**（`grammar.ts` / `parse.ts` / `serialize.ts` /
`types.ts` / `host/summon.ts`）：那是另一条分支刚写完并验过的，这边只消费。

**一格都没填就整栏不写**：`TEAM.md` 那一侧空表与没写不是一回事
（`types.ts` 上 `quickPrompts` 的注释）。交一份空表上去，写回盘上就多出几行空的，
而它们此后每一次往返都在。

## D7　召唤目录也得搬，否则它随「Agent 与技能」页一起消失

实现第 4 步时撞到的：那一页撤掉之后，**「Agent」与「Agent 小队」两个召唤页签
没有任何一页还摆它们**——而 `topos-expert-market` D5 写着「**模型召唤不了自己**，
这是用户唯一够得着 Agent 包的地方，不摆等于那批资产不可达」。

裁决：**那份目录走同一条位置（slot），落到「智能体 → Agent」那一屏上。**

- `SurfaceContext.agentCatalogSlot`：宿主渲染 `SummonCatalogPane`（它读 `summon.list`），
  页面摆位置。与 `externalAgentsSlot` 同一条样板、同一条降级规则。
- 那一屏的「Agent」档因此分两节：**已安装的 Agent**（成品：能力介绍、擅长领域、
  「试试这样问我」，点一张卡就开一件新任务）与**本工作区的 Agent**（自己配的角色，
  可改运行环境、可删）。
- **不许一位出现两次**：`CollaborationPane` 因此只把主协调 Agent 交给下面那一节
  （`experts={[COORDINATOR]}`），召唤得动的那些只由上面那一节列。
  它们仍然整份进组队候选（`agents`），那是另一件事。
- 已安装的**小队**不另开一节：它们本来就在「Agent 小队」那一档里（D3 的合并）。

## D8　「管理技能」不能落在一页能力开关上

「插件」页缺省停在「插件」档（从一级导航点进来要看的是能力与授权）。而输入框里
那条「管理技能」、以及两个旧路由（`expert-skills` / `workflows`，它们从前指的是
「Agent 与技能」页、缺省也是技能档）要的是另一档。

于是多一个路由 `skills`：**同一页，只是停在技能那一档**。不这么分的话，
「管理技能」点下去落在一页开关上——用户读完仍然不知道技能在哪。

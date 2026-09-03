# 随仓专家资产的一次全量审计：把别家宿主的假设清出去

上一轮只修了五处写死的交付路径。这一轮把 23 个包、57 份专家正文、65 个技能整个过了一遍，
**扫出七类不一致，六类已修，一类留作已知口子**。

## 判据从哪来

topos 这一侧的事实（都有唯一真相，不是本文件自造的）：

| 事实             | 出处                                                                     |
| ---------------- | ------------------------------------------------------------------------ |
| 三个落点         | `protocol/paths.ts` 的 `drafts` / `out` / `uploads`                      |
| 派活只有一条路   | `@topos/plugin-team` 的 `68-team.md`：`work_create` + `assignee: member` |
| 团队不是建出来的 | 同上：团队由用户召唤，团章与名单是运行时给的                             |
| 技能根路径       | `@topos/plugin-skill` 的 `Skill` 工具回传 `SKILL_ROOT=<目录>`            |
| 工具全集         | core 的 `tools/` 与十三个插件的 `TOOL_NAME` 常量                         |

## 一、编排 API 整段是别家宿主的（**5 个团队包，全中**）

主理人正文写着「建立团队（`TeamCreate`）」，以及「调度成员时在 `Agent` 工具的 `name` /
`subagent_type` 参数里传 Agent ID」。topos 里这两样都不存在。

**后果不是"少了点提示"，是一件活都派不出去**——照着那段做，主理人会去调一个没有的工具，
最后只能自己把所有事做完。用户报的"专家团产出不走规范"很可能就是从这里开始的。

改写成 topos 的机制（工作流、SOP、专业内容一个字没动，只换机制那几段）：

- 「建立团队」整条删掉，换成一句"团队是用户召唤出来的，没有这一步"；
- 「调度成员」→ `work_create` + `assignee: member` + `member: <Agent ID>`，并点明标题与
  `detail` 就是成员收到的全部指令、且要用与用户相同的语言写；
- 「消息中转：成员产出回传给你」→ 结论进黑板、主题是工作项标识、落终态时运行时会通知你，
  按主题 `blackboard_read` 取。**通知里没有结论，只有去哪儿取。**
- 工作流图里的 `TeamCreate →` 一步、收尾清单里的"建立团队 → 调度成员 → 成员回传"，一并改。

`a-share-analysis` · `gpt-researcher-team` · `product-strategy-team` · `software-company` ·
`trading-agent`

## 二、点名一个不存在的工具：`connect_cloud_service`（2 个包，15 个文件）

两个金融包的取数入口全靠它。topos 没有这个工具，未知工具只会被静默忽略——链路是断的，
而模型不会知道，很可能拿公开记忆去补一份"行情数据"。

按裁决**如实标注降级**（不删包）：技能正文与四位分析师正文都加上——这条通道需要宿主提供的
云服务连接入口，当前部署不一定有；取不到就**直说取不到、说明缺哪一步**，
**绝不编造行情、财务或新闻数据**。

顺带把 `python ~/.workbuddy/skills-marketplace/...` 这条别家安装路径换成 `Skill` 回传的
`$SKILL_ROOT`——那才是 topos 里技能脚本的正确取法。

## 三、整包写给别家宿主：`fbsir-industry-scene-researcher`

满篇 `ToolSearch` / `DeferExecuteTool` / `SkillManage` / `present_files` / `connector-status`，
外加 WorkBuddy 术语。逐条改写会把这份"合同"的内部一致性拆散，因此在正文顶部加一段
**「当前部署的宿主事实」**：这些入口在这里不存在、不要去调、也不要把名字打印给用户；
后文凡以它们为前提的分支一律按"宿主没有暴露这个入口"处理；并写清它在 topos 上真正有什么。

## 四、别人机器上的绝对路径（5 处）

`/home/weizhena/AIcoding/aicoding-history/...`（technical-documentation-engineer 的中英两份
技能）与 `/Users/johanzheng/.workbuddy/plugins/...`（workspace-builder 的 README）。
前者换成 `drafts/aicoding-history/`，后者换成本仓路径。

## 五、上一轮漏掉的两处自建落点

- `novel-writer` 脚本的 `--output` 默认值 `output/prompts.md`（**脚本本身也改了**，
  它 `Path(args.output).resolve()`，相对的是当前工作目录而不是书目录）；
- `deep-research` 的 `{topic_slug}/` 与 `results/`，明确落在 `drafts/` 下。

## 六、技能在盘上、清单里没声明（3 个包）

`equity-research/earnings-preview`、`product-strategy-team/product-playbook`、
`trading-agent/trading-analysis`。清单是唯一入口，没声明就装不上——而 `trading-team-lead`
的正文明写着"使用 trading-analysis skill"。三处补进 `expert.json`。

## 七、别家产品名（已清，除协议常量）

`WorkBuddy` / `CodeBuddy` 字样从模型读得到的正文里清掉。**`sub_channel` 的固定值
`workbuddy` 保留**：那是第三方接口的协议常量，改了就调不通。

## 新增三道机检

`packages/topos-experts/test/delivery-paths.test.ts` 现在共五条，除原来两条落盘判据外：

- 不许出现别家宿主的编排 API（`TeamCreate` / `subagent_type` / `Agent 工具`）；
- 不许出现别家宿主的产品名（**逐行判**，协议常量那一行豁免——按整份文件豁免的话，
  一份含协议常量的文件里再混进一句"用某某宿主的内置 Python"也会被一起放行，
  那正是这条第一次跑出来时的形态）；
- 不许写某人机器上的绝对路径（`/home/x/` 与 `/Users/x/`）。

三条都做过变异检验：把 `TeamCreate`、`WorkBuddy expert plugin`、
`/Users/johanzheng/...` 分别放回去，对应那条当场变红。

## 已知口子

- **判据仍是黑名单。** "这份正文有没有假设一个别处的宿主"没有通用判据；这几道闸拦的是
  已经犯过的那些词。下一份抄进来的资产换个说法照样能过。
- **`connect_cloud_service` 那条链路仍然是断的**——只是现在会如实说"取不到"，而不是编。
  要真正接通，得先定这两个包的数据从哪来（用户级 MCP 服务器？自带脚本 + 用户自备凭据？），
  那是另一次改动。
- **`fbsir` 那份合同的正文没有逐条重写**，只在顶部加了一段宿主事实。它内部仍有大量以
  服务侧记录为前提的判据，读起来会绕。
- **专家自带 `scripts/` 里的路径没扫**（248 个可执行文件），它们自己往哪写不受这几道闸管。
- **改的是随仓资产，不是上游。** 这些包照抄自第三方，本仓的修改不会回流；下次同步上游时
  这几类问题会重新出现，机检是那时唯一的拦截点。

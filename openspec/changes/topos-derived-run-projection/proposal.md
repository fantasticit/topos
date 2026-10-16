# 派生运行的投影口：别人家的键与标志由主人自己裁

## 症状

1. **团长派出的子代理以为自己是团长。** `childAgentConfig` 用 `{ ...base, … }` 造子运行配置，
   团队配置键 `topos.team`（`actor.role` 仍是 `leader`）、管理面配置键 `topos.team.admin` 与
   `teamLeader` / `teamSubagent` / `teamAdmin` 标志原样顺下去：`68-team.md` 渲染给一个不是团长、
   也没有 `work_create` 的运行；`teamToolExtension` 按团长身份把黑板两件套装进它的工具池；
   单人会话派出的子代理则收到 `64-team-admin.md`（组队那一节）。
2. **子运行的子代理标志与配置键各说各的。** 子运行把 `plugin.topos_plugin_subagent` 压成假，
   配置口袋里却留着 `topos.subagent`；白名单含 `subagent_*` 的专家会拿到工具、拿不到说明。
   而事实上那三件工具在派发时根本过不了白名单校验（`resolveExpert` 的已注册工具名取自
   子代理工具并回之前那张表），`DEFAULT_MAX_SUBAGENT_DEPTH = 2` 是一个永远走不到第二层的上限，
   账本的深度检查也只数本会话工作项树上的祖先，跨派生会话那几层数不到。
   （本轮把上限定为 1，嵌套派发不放开；见 design §五。）
3. `team_create` 不查重直接覆写已登记的团队。

## 为什么不能在派生方修第 1 条

子代理包不能依赖团队包（依赖方向 team → subagent），core 不认识任何具体插件。派生方只认识
自己的键；别人的键原样留着就是「文本与事实不同条件」。缺的是一个领域无关的点，让每块能力
在「被派生」的那一刻说一句自己的话。

## 方案

- **core**：`AgentConfig.derivedRunProjectors` + `projectDerivedRunConfig(config, { mark })`
  （`composition/derived-run.ts`）。投影器只看得见、只改得了 `extensions` 与提示词标志，且只许
  收窄（只许删键、留下的键同一引用；标志只许真变假、不许删），越界抛 `DERIVED_RUN_PROJECTION_WIDENED`。
  投影器是配置字段，随 `...base` 传给孙辈。
- **派生方**：`childAgentConfig`（记号 `sub`）与 `memberAgentConfig`（记号 `member`）造完自己
  那份后调 `projectDerivedRunConfig`。
- **团队**：运行附件把 `teamDerivedRunProjector` 挂上。对 `member` 记号原样放行（本包自己的
  派生，`memberAgentConfig` 已显式换成成员身份）；其余派生一律摘掉两个配置键、四枚角色标志置假。
- **子代理深度**：`SubagentSuiteConfig.depth`（主运行缺省 0）。**本轮不放开嵌套**：
  `DEFAULT_MAX_SUBAGENT_DEPTH` 定为 1，子运行恒不带子代理面（理由见 design §五）。机制保留，
  子运行留不留子代理面由同一个判断给出：`depth + 1 < maxDepth` 且专家白名单含全部 `subagent_*`；留则配置键深度加一、
  `plugin.topos_plugin_subagent` 为真、`subagentAsk` 随 `ask`，否则键删掉、两枚标志都假。
  解析专家时把本包三件工具算作已注册；账本以 `baseDepth` 起数，记录上的深度同口径。
- **`team_create`**：重名拒绝，回执写明改名或请用户改工作区里那份配置；64 节合并为「同名的
  专家与团队都不许覆盖」。

## 不做的

- 不给 core 一张「插件声明了哪些键」的白名单表。那要求每个插件在 manifest 里登记配置键，
  而今天真正需要说话的只有团队一家；投影器形状已经让任何一家在需要时自己说。
- 不新增插件贡献种类：投影器在 `PluginRunContribution.attach` 返回的配置上挂，两个组合根的
  装配代码一行不改（运行附件本来就由平台按插件代次调用）。

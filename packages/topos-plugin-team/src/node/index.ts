/**
 * `@topos/plugin-team/node` —— 团队来源的 Node 实现。
 *
 * **与主入口分开**，与 `@topos/plugin-workflow/node` 同一条理由：主入口是纯逻辑
 * （解析、编排权、黑板、成员执行体），这一半碰盘。分开之后，一个把团队配置存在
 * 别处（数据库、远端）的宿主可以只引主入口，自己实现 `TeamSource`。
 *
 * 目录布局（`<ws>/teams/<name>/TEAM.md`）由本插件经 `WorkspacePaths.dataDir` 自己算（`teamsDirOf`），
 * core 的工作区布局不再认识团队。
 */
export {
  createNodeTeamSource,
  TEAM_FILE_NAME,
  TEAMS_DATA_DIR,
  teamsDirOf,
  type NodeTeamSourceOptions,
} from './source.js';
export {
  createNodeAgentProfileSource,
  type AgentProfileSource,
  type NodeAgentProfileSourceOptions,
} from './agent-profile-source.js';
export { probeA2aAgent, type A2aAgentCard, type A2aFetcher } from './a2a-agent.js';

/*
 * ## `discoverLocalAgents()` 已退役
 *
 * 它扫 `PATH`、`~/.local/bin`、`~/.nvm/versions/node/*` 与 macOS 上的 ChatGPT.app，
 * 逐个跑一次 `--version`，用来填「创建 Agent」那张运行时表。
 *
 * 退役的理由不是它不管用，是**「哪些运行时可用」不该有两个主人**
 * （`topos-agent-runtime` D4）：用户在「Agent 运行时」那一档把 Codex 的路径改到另一个
 * 版本，这次扫描仍会把 `PATH` 上那个旧的列出来，而两条都叫「本机 Codex」——一个说不清
 * 哪条作数的列表，比一条都没有更糟。同一件事的 `--version` 探测现在只剩一处，
 * 在 `@topos/plugin-external-agent` 的 `check.ts`。
 */

/*
 * ## `createBuiltinTeams()` 与 `assets/teams/` 已退役
 *
 * 本包此前随包发布三份 `TEAM.md`（`research-team` / `product-team` / `software-team`）。
 * 它们与 `@topos/experts` 里的三个专家团包（`gpt-researcher-team` /
 * `product-strategy-team` / `software-company`）**是同一批团队的两个版本**，
 * 各有各缺的那一半，而没有任何一处代码知道它们是同一个团队
 * （`topos-expert-market` 已知口子 ⑭）。
 *
 * 用户的裁决：以 workbuddy 那套为准。随仓预制的团队现在**只有专家包一种表示**，
 * 由 `expertPackageTeams()` 读出来（团章是主理人的正文）。
 *
 * **实测的爆炸半径**：移走这三份资产再跑全量是 **9 条红 / 6 个文件 / 2 个包**
 * （plugin-team 2/2、host 7/4），全部是「内置团队清单不能是空的」那一类断言。
 * 与 core 那 8 份专家 JSON 的 41/17/7 不是一个量级——退役这一刀便宜得多。
 *
 * `createNodeTeamSource` **留着**：`<ws>/teams/<名>/TEAM.md` 仍然是用户与
 * `team_create` 手写一个团队的落点。退役的是「随仓预制的团队用 `TEAM.md` 表示」
 * 这件事，不是这个文件格式本身。
 */

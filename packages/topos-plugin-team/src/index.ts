/**
 * `@topos/plugin-team` —— 专家团：**配置，不是临时组队**。
 *
 * 它此前是 `@topos/core` 的 `src/team/` + `src/tools/team-tools.ts` +
 * `src/tools/team-admin-tools.ts` + `src/composition/{member,member-claim,team,team-prompt}.ts`
 * + `src/node/team-source.ts` + `prompts/64-team-admin.md` + `prompts/68-team.md`
 * + `prompts/69-team-member.md`
 * + `assets/teams/`，一共九处。硬切 C6-1 之后 core 连**词汇表**也不留：成员四帧与唤醒事件
 * 改走插件命名空间（`protocol/member-frames.ts`、`events.ts`），浏览器侧经 `./browser` 引用。
 *
 * **一条实现、一条投影规则、一个装配字段、一个提示词变量都没留下**：
 * `ToolSuiteConfig.team` / `teamAdmin`、`AgentConfig.members`、
 * `WorkspaceContext.teams`、`prompt-flags.ts` 里那两行、`PROMPT_VAR_NAMES` 里那三行、
 * `BUILTIN_AGENT_EXTENSIONS` 里那一条、`WorkAssignee` 里那一支硬编码的
 * `{ kind: 'member' }`，全都跟着走了。
 *
 * ## 各模块守什么
 *
 *  - `types.ts`：形状与词汇表，以及**这一支执行者的信封**（D5）；
 *  - `member-ref.ts`：派发键与实例身份 `ref` 的**构造与解析**，零运行时依赖、界面直引；
 *  - `parse.ts` / `serialize.ts` / `grammar.ts`：团章的读写；
 *  - `authority.ts`：编排权，**纯函数**，判定只此一处；
 *  - `blackboard.ts`：成员之间唯一的间接通道；
 *  - `member-registry.ts`：会话级的在飞名册（中止信号的主人）；
 *  - `member.ts`：成员执行体——把一条"指派给某成员"的工作项变成一次真的在跑的运行；
 *  - `member-claim.ts`：成员落终态之后**把团长叫醒**的那条认领源；
 *  - `load.ts`：召集之前把团章与它引用的专家全部校验一遍；
 *  - `prompt.ts`：团章 → 三个模板变量；
 *  - `runtime.ts`：接进一次运行的那几样。
 *
 * ## 它依赖谁
 *
 * `@topos/plugin-work`（工作项是成员执行体的账本与编排权的判据）与
 * `@topos/plugin-subagent`（**「成员不许派子代理」这条规矩的主人是团队**，
 * 由 `memberAgentConfig` 把子代理那个配置键整个删掉来兑现）。两条依赖都是单向的。
 *
 * ## 装配
 *
 * 公共入口只导出 API，不改写全局注册表。标准插件入口统一登记投影、工具、控制面与界面；
 * 手工组合根若不走 catalog，则不能获得 Team 的工具、agent 与提示词投影。标准路径会装配：
 *
 *  1. `extensions[TEAM_CONFIG_KEY]`（这一轮带着谁）与 `extensions[TEAM_ADMIN_CONFIG_KEY]`
 *     （能不能召集和组建）——两者**装配条件相反**，见 `runtime.ts` 的文件头；
 *  2. 激活本包的 `WORK_EXECUTOR_SLOT` provider；它按运行原子贡献成员执行体、
 *     模型可见的成员分支与编排权闸；
 *  3. catalog 贡献的工具与 agent 扩展；
 *  4. catalog 贡献的提示词目录及其静态标志声明；
 *  5. Team 运行附件按最终配置投影本轮提示词标志与变量。
 *
 * 另外还要给工作项的执行体注册表登记一条 `MEMBER_ASSIGNEE_KIND` 的执行体
 * （`createMemberStarter` 造的那个），否则派给成员的项会停在进行中。
 */
/**
 * 成员实例身份（`ref`）的构造与解析。**必须成对转出去**：造它的是本包，
 * 而拆它的是宿主控制面与桌面界面——只转出构造的那半年正是这次事故的根因
 * （界面拆不动，就把整串 `ref` 当人名印了出来）。
 *
 * **界面走的不是这个入口，是 `@topos/plugin-team/member-ref`**：这一份连着
 * `runtime.ts`（`node:path` / `node:url`），webview 引进去的失败形态是白屏。
 * 那个窄入口就是下面这个模块本身，因此两条路上是同一份实现。
 */
export {
  MEMBER_ASSIGNEE_KIND,
  memberOfRef,
  memberRefOf,
  type MemberRefParts,
} from './member-ref.js';

export {
  TEAM_ERROR_CODES,
  TEAM_ROLES,
  TeamError,
  memberAssignee,
  memberParamsOf,
  type BlackboardEntry,
  type MemberName,
  type TeamActor,
  type TeamConfig,
  type TeamErrorCode,
  type TeamMember,
  type TeamName,
  type TeamRole,
  type TeamSource,
  type WorkflowName,
} from './types.js';

export { assertTeamExpertsExist, assertTeamMembersExist, parseTeamConfig } from './parse.js';
export type { MemberRuntimeLabels } from './prompt.js';
export { serializeTeamConfig } from './serialize.js';

/*
 * **专家包 → 团队**（`topos-expert-market` 口子 ⑭ 的了结）。必须转出去：
 * 随仓预制的团队现在只有专家包一种表示，而读包的是两个组合根。
 *
 * `teamFromExpertPackage` 是纯函数，`expertPackageTeams` 把一批包做成一个只读来源，
 * `overlayTeams` 让工作区自己写的那些盖过它们。三样都在这里，因为
 * **「一个团队是什么」只该有一个答案**，而那个答案现在住在这三个函数里。
 */
export { expertPackageTeams, overlayTeams, teamFromExpertPackage } from './from-package.js';
export {
  LOCAL_AGENT_PROVIDERS,
  parseAgentProfile,
  serializeAgentProfile,
  type A2aAgentRuntime,
  type AgentProfile,
  type AgentRuntime,
  type LocalAgentProvider,
  type LocalAgentRuntime,
  type ToposAgentRuntime,
} from './agent-profile.js';

/*
 * 展示面（`topos-expert-market` D1 / 第 7 步）。**必须转出去**：消费者是宿主与界面
 * （团队详情、目录卡、召唤芯片），而回退链只此一份——散在使用点，「这个团里那位
 * 叫什么」就会有三个答案。与 `serializeTeamConfig` 不同，它**产不出 `TeamConfig`**
 * （只产视图），因此不碰 P7 那条「运行时没有新建团队这条路径」的审计。
 */
export {
  teamDisplayOf,
  type ExpertDisplayLookup,
  type TeamDisplay,
  type TeamMemberDisplay,
} from './display.js';

/**
 * 在飞成员的会话级名册。**装配点要它**：成员的中止信号由它给，而不是由团长那一次
 * 运行给——那正是「团长一收场，派出去的人全被杀」的根因。
 */
export {
  DEFAULT_MEMBER_TIMEOUT_MS,
  createMemberRegistry,
  type InFlightMember,
  type MemberRegistry,
  type MemberRegistryOptions,
  type MemberSettlement,
  type MemberTicket,
} from './member-registry.js';

export { authorize, type TeamAuthorityContext, type TeamAuthorization } from './authority.js';

export {
  BLACKBOARD_RECORD_TYPE,
  DEFAULT_BLACKBOARD_STREAM_ID,
  openBlackboard,
  type Blackboard,
  type BlackboardOptions,
  type BlackboardPost,
  type BlackboardQuery,
  type BlackboardRecord,
  type PostedEntry,
} from './blackboard.js';

/**
 * 黑板的**未读游标**（`topos-team-orchestration` D3）。**必须转出去**：推进它的是
 * 工具面（本包），读它算未读数的是宿主的控制面与桌面界面——三处不共用同一份判据的话，
 * 屏幕上那格与模型手里那份「读到哪儿」会各说各的。
 *
 * **界面走的不是这个入口，是 `@topos/plugin-team/cursor`**：这一份连着 `runtime.ts`，
 * 而那里有 `node:path` / `node:url`，webview 引进去的失败形态是白屏（`topos-app` 的
 * `test/package/dependency-audit.test.ts` 记着同形态的两次）。那个窄入口**就是下面
 * 这个模块本身**，因此两条路上是同一份实现，不是两份说好要一致的实现。
 *
 * 只转出**真有消费者**的那几个：`advancedCursor` 与 `BLACKBOARD_CURSOR_DIRNAME`
 * 从前也在这张表上，而它们转出去之后全仓零消费者——一个没有消费者的导出会被下一个人
 * 读成"外面有人靠它"，从此不敢改。
 */
export {
  blackboardReaderOf,
  openBlackboardCursors,
  unreadCountOf,
  type BlackboardCursor,
  type BlackboardCursorOptions,
  type BlackboardCursors,
  type CursorMark,
  type CursorReadShape,
} from './blackboard-cursor.js';

export {
  TEAM_TOOL_NAMES,
  createTeamTools,
  type TeamToolName,
  type TeamToolsOptions,
} from './tools.js';
export {
  TEAM_ADMIN_TOOL_NAMES,
  createTeamAdminTools,
  type TeamAdminToolName,
  type TeamAdminToolsOptions,
} from './admin-tools.js';

/**
 * 团队成员的执行体。**装配点要它**：把一条"指派给某成员"的工作项变成一次真的在跑的
 * 运行，是 `assignee → 执行体` 那条路上 `MEMBER_ASSIGNEE_KIND` 那一支的实现。
 */
export {
  createMemberStarter,
  isMemberSessionId,
  MEMBER_SESSION_MARK,
  memberAgentConfig,
  memberSessionIdOf,
  type MemberExecution,
  type MemberDelegate,
  type MemberDelegateInput,
  type MemberOutcome,
  type MemberStartOptions,
  type MemberStarter,
  type MemberStarterOptions,
} from './member.js';

/** 成员把团长叫醒的那条认领源。装配点不必自己拼，派生运行扩展已经接好了。 */
export { memberAwareClaim, memberWakeupEvent, memberWakeupTextOf } from './member-claim.js';

export {
  TEAM_NOT_FOUND_CODE,
  TeamCompositionError,
  loadTeam,
  type TeamLoadOptions,
} from './load.js';
export {
  teamAdminPromptVars,
  teamPromptVars,
  type TeamAdminPromptVars,
  type TeamPromptVars,
} from './prompt.js';

export {
  MEMBER_WAKEUP_EVENT,
  memberWakeupDisplayOf,
  memberWakeupEventOf,
  memberWakeupReplayEntry,
  type MemberWakeupEvent,
  type MemberWakeupPayload,
} from './events.js';
export * from './protocol/member-frames.js';
export * from './protocol/member-cards.js';
export { memberCardDisplayOf, memberCardFrameOf, withMemberCards } from './member-card-store.js';
export { memberActivityFrameOf, type MemberActivityFrame } from './member-activity.js';
export {
  MEMBER_HISTORY_EVENT,
  memberHistoryDisplayOf,
  memberHistoryEventOf,
} from './member-history.js';
export { createTeamWorkExecutorProvider } from './work-executor.js';

export {
  TEAM_ADMIN_CONFIG_KEY,
  TEAM_ADMIN_PROMPT_FLAG,
  TEAM_AUTO_DISPATCH_FAILED_CODE,
  TEAM_CONFIG_KEY,
  TEAM_MEMBER_PROMPT_FLAG,
  TEAM_PLUGIN_ID,
  TEAM_PROMPTS_DIR,
  TEAM_PROMPT_FLAG,
  TEAM_SUBAGENT_PROMPT_FLAG,
  blackboardCursorsFor,
  blackboardFor,
  createMemberRegistryPool,
  teamAdminConfigOf,
  teamAgentExtension,
  teamConfigOf,
  teamPromptDir,
  teamPromptFlags,
  teamPromptVarsOf,
  teamToolExtension,
  type MemberRegistryPool,
  type MemberRegistryPoolOptions,
  type TeamAdminRoster,
  type TeamAdminRuntimeConfig,
  type TeamHostConfig,
  type TeamRuntimeConfig,
} from './runtime.js';

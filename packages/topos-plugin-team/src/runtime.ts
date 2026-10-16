/**
 * 团队插件**接进一次运行**的那几样：两个配置口袋、在飞名册的池子、派生运行扩展、
 * 工作项那一支执行者、提示词目录与变量。
 *
 * ## 为什么是**两个**配置键
 *
 * `TEAM_CONFIG_KEY` 说的是"这一轮带着谁"，`TEAM_ADMIN_CONFIG_KEY` 说的是"能不能召集
 * 和组建"。两者的装配条件**恰好相反**：管理面要在"还没有团队"的时候就在——跟着团队
 * 装的话，模型永远召集不了第一个团队（用户实测撞上过那句「llm 说没有 team 这个专家」）。
 * 合成一个键就表达不出这件事。
 *
 * ## 在飞成员名册为什么是**池子**而不是一份名册
 *
 * 名册按**会话**索引：成员执行的是一条会话作用域的工作项，而 `run` 是四层里最短命的
 * 一层（此前成员接的是团长那一次运行的中止信号，团长一收场在飞的成员当场被杀）。
 *
 * 放进配置的是**池子**而不是取好的那一份，这一条是本次外置顺手消掉的一个坑：
 * 配置会顺着 `...base` 传给派生出去的运行（成员自己、团长派的子代理），而它们跑在
 * **自己的会话**上（`memberSessionIdOf` / `childSessionIdOf`）。池子按会话取，
 * 于是它们拿到的必然是一份**空名册**——空名册的 `waitFor()` 与 `claimSettled()` 都立刻
 * 返回，行为与"没装"逐字相同。
 *
 * 此前那两行 `members: undefined`（`memberAgentConfig` 与 `childAgentConfig` 各一）
 * 因此不再需要：「派生运行不许继承在飞名单」从一条**要记得写**的纪律，变成一条
 * **结构上不可能违反**的性质。这正是骨架那句「生命周期挂在作用域上」该有的样子。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { AGENT_PRE_STEP } from '@topos/core';
import type {
  AgentEventSink,
  Disposer,
  ExpertSource,
  RunContext,
  SectionOrigin,
  Tool,
  ToolExtension,
} from '@topos/core';
import { PLUGIN_INTERCEPTOR_ORDER_RANGE } from '@topos/core/extension';
import type { AgentExtension, RunInterceptor } from '@topos/core/extension';
import { SUBAGENT_CONFIG_KEY } from '@topos/plugin-subagent';
import { workRootOf, workStoreFor } from '@topos/plugin-work';
import type {
  WorkAssignee,
  WorkAssigneeContribution,
  WorkId,
  WorkItem,
  WorkOperationGate,
  WorkStore,
} from '@topos/plugin-work';

import { authorize } from './authority.js';
import { autoDispatchReady, awaitTerminal, type TerminalWaitTarget } from './auto-dispatch.js';
import { openBlackboard, type Blackboard } from './blackboard.js';
import { openBlackboardCursors, type BlackboardCursors } from './blackboard-cursor.js';
import { memberAwareClaim, type MemberSettledHook } from './member-claim.js';
import type { MemberRegistry, MemberRegistryOptions } from './member-registry.js';
import { createMemberRegistry } from './member-registry.js';
import { teamAdminPromptVars, teamPromptVars, type MemberRuntimeLabels } from './prompt.js';
import { createTeamAdminTools } from './admin-tools.js';
import { createTeamTools } from './tools.js';
import {
  MEMBER_ASSIGNEE_KIND,
  memberAssignee,
  type TeamActor,
  type TeamConfig,
  type TeamSource,
} from './types.js';

/** 本包的 id。提示词目录的来源标识与它一致，`order` 越界时错误信息里印的就是它。 */
export const TEAM_PLUGIN_ID = '@topos/plugin-team';

/** 「这一轮带着谁」。**不给即单人会话**：一次编排权判定都不做，也没有黑板。 */
export const TEAM_CONFIG_KEY = 'topos.team';

/** 「能不能召集和组建」。与上面那个**分开给**，理由见文件头。 */
export const TEAM_ADMIN_CONFIG_KEY = 'topos.team.admin';

/** 主理人团队提示词的装配标志名（`68-team.md` 的 `when`）。 */
export const TEAM_PROMPT_FLAG = 'teamLeader';

/** 成员提示词的装配标志名（`69-team-member.md` 的 `when`）。 */
export const TEAM_MEMBER_PROMPT_FLAG = 'teamMember';

/** 管理面那一节提示词的装配标志名（`64-team-admin.md` 的 `when`）。 */
export const TEAM_ADMIN_PROMPT_FLAG = 'teamAdmin';

/**
 * 「团长手上同时有子代理工具」那一小节的装配标志名（`68-team-subagent.md` 的 `when`）。
 *
 * 不引用子代理插件自己的合成标志 `plugin.topos_plugin_subagent`：那个标志只在子代理插件
 * 进了本次插件代次时才被声明，缺席时 `when` 引用它会让整份提示词以 `UNKNOWN_FLAG` 装不
 * 出来。这里的判据是**这次运行的配置里有没有子代理那个键**——与 `subagent_start` 进不进
 * 工具表同一个事实（`subagentAgentExtension` 读的正是它）。
 */
export const TEAM_SUBAGENT_PROMPT_FLAG = 'teamSubagent';

/**
 * 会话级在飞成员名册的**池子**，外加它的两条收场路径。
 *
 * 超时留痕走注入的出口而不是帧：墙钟上限到点的那一刻多半**没有活着的运行**，
 * 借一个已经丢掉的运行 journal 发帧就是「迟到帧带着旧 `runId` 挤进下一轮」。
 * 而这条痕不能省——收场条件改成「模型说完了**且**派出去的人都回来了」之后，
 * 一个挂死的成员会把整条会话拖在"运行中"上，屏幕上只剩一个转了很久的圈。
 */
export interface MemberRegistryPool {
  /** 这条会话的名册，**没有就现造一份**。 */
  of(sessionId: string): MemberRegistry;
  /** 掐掉这条会话在飞的全部成员。返回掐了谁；没有名册就是没派过人，返回空表。 */
  cancel(sessionId: string, reason: string): readonly string[];
  /** 会话没了（归档 / 移除）：先掐干净，再把这份名册丢掉。 */
  drop(sessionId: string, reason: string): void;
}

export interface MemberRegistryPoolOptions {
  /**
   * 单个成员的墙钟上限。**不给就是不设**——真实任务里确实有跑得久的活，而一条按分钟计的
   * 默认上限会在半路把它掐了（原委见 `member-registry.ts` 的「墙钟上限」一节）。
   */
  readonly timeoutMs?: number | undefined;
  /** 到点被掐时的留痕出口。**不给就只有工作项上那条 `cancelled` 说得出话**。 */
  readonly onTimeout?:
    | ((sessionId: string, entry: { member: string; workId: string }, timeoutMs: number) => void)
    | undefined;
}

export function createMemberRegistryPool(
  options: MemberRegistryPoolOptions = {},
): MemberRegistryPool {
  const pools = new Map<string, MemberRegistry>();
  return Object.freeze({
    of(sessionId: string): MemberRegistry {
      const found = pools.get(sessionId);
      if (found !== undefined) {
        return found;
      }
      const registryOptions: MemberRegistryOptions = {
        ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
        ...(options.onTimeout === undefined
          ? {}
          : {
              onTimeout: (entry, timeoutMs): void => {
                options.onTimeout?.(sessionId, entry, timeoutMs);
              },
            }),
      };
      const made = createMemberRegistry(registryOptions);
      pools.set(sessionId, made);
      return made;
    },
    cancel(sessionId: string, reason: string): readonly string[] {
      return pools.get(sessionId)?.cancelAll(reason) ?? [];
    },
    drop(sessionId: string, reason: string): void {
      pools.get(sessionId)?.cancelAll(reason);
      pools.delete(sessionId);
    },
  });
}

/** 「这一轮带着谁」那份配置。 */
export interface TeamRuntimeConfig {
  readonly actor: TeamActor;
  readonly config: TeamConfig;
  /**
   * **这一轮真正装上的那份专家来源**（含插件与专家包贡献的那一层）。
   *
   * 放在这里而不是让成员执行体自己去 `workspace.experts` 取，是因为
   * **「这个成员存不存在」在一次运行里只能有一个答案**。此前是两个：装配那一侧用
   * 组合根叠好的那一份（`assertTeamMembersExist`），成员执行体用工作区那一层
   * （`parent.session.workspace.experts`）。两份不一致的现象实测过——随仓预制的
   * 专家团搬进专家包之后，`work_create(assignee: member)` 建得出来、编排权也放行，
   * 而推进到进行中的那一刻只得到一条通知：「没有名为 requirement-analyst 的专家」，
   * 那条项从此停在进行中。
   *
   * **可选**：装配点没交这一份时，成员执行体只能如实报「装配还没完成」——比悄悄
   * 退回工作区那一层强，后者恰恰是那个洞本来的形状。
   */
  readonly experts?: ExpertSource | undefined;
  /**
   * 黑板。不给即按标准落点自建（`<ws>/work` 那条流之外的自己一条）。
   * 可覆盖是为了让宿主把黑板接到自家的协作系统上。
   */
  readonly blackboard?: Blackboard | undefined;
  /**
   * 在飞成员名册的池子。**给了它，这次运行的收场条件就变严**：模型说完话之后，
   * 还要等这次派出去的成员都落终态。不给即整块不装，行为与从前一字不差。
   */
  readonly members?: MemberRegistryPool | undefined;
  /** 成员执行器所需的宿主端口；具体执行器仍由本插件的消费槽 provider 创建。 */
  readonly execution?:
    | {
        readonly delegate?: import('./member.js').MemberStarterOptions['delegate'];
        readonly instructions?: import('./member.js').MemberStarterOptions['instructions'];
      }
    | undefined;
  /**
   * **按沙箱权限档位授权给成员的额外可写根**，绝对路径。
   *
   * 启用的 owner 声明相对落点，平台聚合、校验后由组合根按工作区物化为绝对路径。
   * 组合根不识别 owner，本包也不解释目录语义。
   *
   * 完整的来龙去脉（为什么只读的成员也必须交得出产出、为什么不把它改成
   * `workspace-write`）写在 `MemberStarterOptions.extraWritableRootsByMode` 上。
   * **不给就一个根都不开。**
   */
  readonly extraWritableRootsByMode?:
    | {
        readonly readOnly: readonly string[];
        readonly workspaceWrite: readonly string[];
        readonly workspaceRootIdentity?: string | undefined;
      }
    | undefined;
  /**
   * **每位成员实际由谁在跑**，按稳定专家标识索引（见 `prompt.ts` 的
   * `MemberRuntimeLabels`）。由组合根填：运行方式是 Agent 档案上的事实，本包只认识
   * 团队配置。不给即名单与从前逐字相同——明确的降级，不是猜一个。
   */
  readonly memberRuntimes?: MemberRuntimeLabels | undefined;
}

/**
 * 管理面这一轮**已登记的名字**：团队与专家各一张。
 *
 * 渲染进 `64-team-admin.md`（`{{teamAdminTeams}}` 写名字、`{{teamAdminExperts}}` 只报数，
 * 理由见 `prompt.ts` 的 `teamAdminPromptVars`），于是模型不必靶着一次 `team_start` 的报错
 * 去打探有哪些团队，也不必依赖一件可能不在场的 `subagent_experts`。由运行贡献在物化时
 * 读一次来源填上；不给即渲染成「尚未登记」/「0 位」。
 */
export interface TeamAdminRoster {
  readonly teams: readonly string[];
  readonly experts: readonly string[];
}

/** 「能不能召集和组建」那份配置。 */
export interface TeamAdminRuntimeConfig {
  /** 团队配置的来源。管理面要 `load` 挡住覆盖、要 `save` 落盘。 */
  readonly teams: TeamSource;
  /** 会话选择存在哪是宿主的事（桌面端落一份具名小文档，命令行可以只存在内存里）。 */
  readonly select: (name: string) => Promise<void>;
  /** 已登记的团队名与专家名（见 {@link TeamAdminRoster}）。 */
  readonly roster?: TeamAdminRoster | undefined;
}

/**
 * 本包从 `AgentConfig` 上只读这两样。
 *
 * `events` 是自动派发那条路带进来的，且**只用来说一句"这次没推成"**：那条路跑在一次
 * 收场的路径上，抛出去只会把一次本来收好的运行拖成异常收尾，而"下一项没自动开工"这件事
 * 不说出来的话，屏幕上就只剩一个停着不动的待办项。不给即那句话没人听得见——**明确的降级**。
 */
export interface TeamHostConfig {
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
  readonly events?: AgentEventSink | undefined;
}

/** 自动派发没跑成时那条通知的码。 */
export const TEAM_AUTO_DISPATCH_FAILED_CODE = 'topos.team.auto-dispatch-failed';

/**
 * 自动派发没跑成时**对用户说的那句话**，按 `rules/user-facing-copy.md` 的三段式。
 *
 * ## 上一版错在哪（三处，逐条对应）
 *
 * 上一版是「……请在**工作项列表**里手动把下一项**设为进行中**。原因：${error.message}」。
 *
 *  1. **界面上没有"工作项列表"**。那张卡自己的标题是「任务列表」
 *     （`topos-app/src/process-names.ts` 的 `TASK_LIST_LABEL`，由 `TaskListCard.tsx` 用作卡头）。
 *     **顺带记一笔查出来的事**：会话回放那一侧把同一件东西叫「任务清单」
 *     （`session-replay-view.ts` 的 `REPLAY_ENTRY_LABELS`）——同一个东西两个名字，
 *     本身就违反 `rules/user-facing-copy.md` 的术语表。这一版索性不点名那张卡，
 *     绕开了它；但那处不一致还在，记在 `topos-team-activity/tasks.md` 的口子里。
 *  2. **更糟的是"设为进行中"这个动作根本不存在**：`TaskListCard.tsx` 上一个按钮、
 *     一个 `onClick` 都没有，那张卡是只读的。规则逐字点名了这一条——
 *     「更糟的是指向一个不存在的动作」。
 *  3. **`error.message` 是 JS 异常原文**，不是"用户能理解的原因"。
 *
 * ## 这一版第三段为什么是"在对话中提出"
 *
 * 用户此刻真做得到的动作只有一个：对话框还在，跟主理人说一句就行——推进工作项这件事
 * 本来就是模型手里的能力，而界面上没有任何一处让用户自己推。**指得到、点得着**，
 * 这是这条规则对第三段的全部要求。
 *
 * ## 异常原文为什么还留着，只是挪了位置并改了名分
 *
 * `NoticeEvent` 只有 `level / message / code` 三个字段（协议已冻结），**没有第二个
 * 通道**装诊断信息。整句删掉的代价是：产线上这条通知一旦出现，没有任何一处说得出
 * 它为什么出现。所以按本仓已有的那个样子办——`member.ts` 的 `terminalTextOf`
 * 「终态说成中文，原始枚举进括号」——把它**放到可执行的下一步之后**、并明确标成
 * 技术细节：它不再冒充"原因"那一段，用户读完前面三段已经知道该做什么了。
 */
/**
 * **可执行的那一步。** 三段式里这一段是整条消息存在的理由——用户此刻真做得到的只有
 * 这一件事。**导出是给用例用的**：钉住这个常量，删掉这一段当场就红，而措辞怎么润色
 * 都不会假红（`SUPERSEDED_NOTE` 是同一个办法）。
 */
export const AUTO_DISPATCH_ACTION = '您可以在对话中要求继续推进后续工作。';

/**
 * **发生了什么。** 三段式的第一段——少了它，用户读到的是「您可以要求继续推进」而完全
 * 不知道出了什么事。同样导出给用例钉住：它此前一个守护者都没有。
 *
 * **三期删掉了开头的"一位成员完成工作后"**：自动派发从此有两个挂点，另一个跑在团长
 * 每一步的开头，那时**没有任何人刚完成工作**。留着那半句的话，两条路里必有一条在对
 * 用户说一件没发生的事——而"发生了什么"这一段说错，比不说更糟。
 */
export const AUTO_DISPATCH_WHAT_HAPPENED =
  '系统在检查后续工作时出错，这一次没有自动开始新的工作项。';

/** 技术细节那一段的抬头。**它必须排在可执行的一步之后**，否则异常原文会冒充"该做什么"。 */
export const AUTO_DISPATCH_DETAIL_PREFIX = '（技术细节：';

export function autoDispatchFailedMessage(error: unknown): string {
  return `${AUTO_DISPATCH_WHAT_HAPPENED}${AUTO_DISPATCH_ACTION}${AUTO_DISPATCH_DETAIL_PREFIX}${messageOf(error)}）`;
}

/**
 * **被任务清单拒回来**那一句的第一段。与上面那句**分开**，因为它们是两件事：
 * 上面那句说的是"出错了"（读不动盘、写不进去），这一句说的是"清单不同意"
 * ——后者是一次正常的裁决，不是故障。
 *
 * ## 它此前整个没有出口
 *
 * `autoDispatchReady` 拿到 `result.ok === false` 时**一个字都不说**，只是跳过那一项。
 * 而这条路是可达的：挑选用的索引（`store.load()` 的**可见项**）比写入那一刻真正裁决
 * 的那道闸（`store.ts` 的 `applyBatch` 用**全集**）窄一圈。用户端的现象是待办不动、
 * 零通知——与"团队安静地停了"逐字同形，而那正是本包反复在修的东西。
 */
export const AUTO_DISPATCH_REJECTED_WHAT_HAPPENED =
  '任务清单没有接受这次自动开始，这一次没有新的工作项开始。';

export function autoDispatchRejectedMessage(code: string, detail: string): string {
  return `${AUTO_DISPATCH_REJECTED_WHAT_HAPPENED}${AUTO_DISPATCH_ACTION}${AUTO_DISPATCH_DETAIL_PREFIX}${code}：${detail}）`;
}

/** 取本次运行的团队身份。**认不出即单人会话**。 */
export function teamConfigOf(config: TeamHostConfig): TeamRuntimeConfig | undefined {
  return config.extensions?.[TEAM_CONFIG_KEY] as TeamRuntimeConfig | undefined;
}

/** 取本次运行的团队管理面配置。**认不出即这个部署不支持由模型切换团队**。 */
export function teamAdminConfigOf(config: TeamHostConfig): TeamAdminRuntimeConfig | undefined {
  return config.extensions?.[TEAM_ADMIN_CONFIG_KEY] as TeamAdminRuntimeConfig | undefined;
}

/**
 * 这次装配的黑板。**跟着团队配置走**：没有团队就没有黑板——它是成员之间唯一的
 * 间接通道，单人会话里读写一块只有自己的黑板没有任何意义。
 */
export function blackboardFor(run: RunContext, team: TeamRuntimeConfig): Blackboard {
  const workspace = run.session.workspace;
  const workRoot = workRootOf(workspace.scope.dir);
  return (
    team.blackboard ??
    openBlackboard({
      team: team.actor.team,
      store: workspace.process.storage.createEventStore(workRoot, {
        recoverDuplicateSequences: ['blackboard'],
      }),
    })
  );
}

/**
 * 这次装配的**黑板未读游标**（D3）。
 *
 * **落点与黑板同根**（`<ws>/work`）：换一条路径的后果是工具推进的那份游标与界面读的
 * 那份不是同一个，而两边各自都不会报错——屏幕上那一格恒不回落。
 *
 * **黑板被宿主接管时一份都不装**：那时结论落在别人家的系统里，`seq` 由那边发号，
 * 照记只会得到一份对不上号的水位。明确的降级——未读数退回累计写入数，与这一格
 * 从前的形态逐字相同。
 */
export function blackboardCursorsFor(
  run: RunContext,
  team: TeamRuntimeConfig,
): BlackboardCursors | undefined {
  if (team.blackboard !== undefined) {
    return undefined;
  }
  const workspace = run.session.workspace;
  return openBlackboardCursors({
    docs: workspace.process.docs,
    root: workRootOf(workspace.scope.dir),
    team: team.actor.team,
  });
}

/**
 * `member` 那一栏的入参说明。**两档说的不是一件事，不能共用一句话。**
 *
 * 团长这一档必须点名"必填"并把名单印出来。用户实测撞的正是它：模型填了
 * `assignee: member` 却漏了 `member`，回来一句「assignee 只能是 self / job / user /
 * member」——它明明照着填了那四个之一。拒绝正文由 `@topos/plugin-work` 的
 * `parseAssignee` 拼，而贡献接口只允许 `parse` 返回一个裸的 `null`：**这一支没有
 * 任何通道说得出"你漏了哪个字段"**（D5 之前那句话是硬编码的「member 必须带 member」，
 * 外置之后退化成了「能力块自带的那些各自还要带自己那个字段（见入参说明）」）。
 * 「见入参说明」是这一支唯一还剩的通道，那就得让它真的说得清。
 *
 * 名单**从这次的团队配置现算**，不写死：写死的那一版换个团队就在骗人。它顺带回答
 * 模型的第二个问题——这个团里到底有谁；此前那份答案只在提示词节里，而
 * `64-team-admin.md` 那一轮根本没有它。
 *
 * 成员这一档反过来：不填即"本人"（下面 `fallback` 接管了缺省）。给成员也印一句
 * "必填"，等于教它去填一个它填了反而会被编排权拒掉的字段——它只能指派给自己。
 */
function memberFieldDescription(team: TeamRuntimeConfig): string {
  const self = team.actor.member;
  if (self !== undefined && self !== '') {
    return `assignee 为 member 时的成员名。不填即你自己（${self}）——你只能指派给自己。`;
  }
  const roster = team.config.members.map((one) => one.name).join(' / ');
  return (
    `assignee 为 member 时的成员名，**assignee 填 member 时这一项必填**（漏了它这次建项会被拒）。` +
    `只能是团里这些人：${roster === '' ? '（这个团一个成员都没有）' : roster}。`
  );
}

/**
 * 团队给工作项面加的那一支执行者。
 *
 * 它与那一道闸**两样一起给、不分成两个字段**（见 `teamWorkContribution`）：闸判的是
 * "这是谁的节点"，而"谁的节点"正是这一支执行者写进树里的东西。分开配的话，
 * 第一个只配了其中一样的部署会得到一棵**判不出归属**的树。
 */
function teamAssignee(team: TeamRuntimeConfig): WorkAssigneeContribution {
  const self = team.actor.member;
  return {
    name: 'member',
    description: '团队成员',
    properties: { member: { description: memberFieldDescription(team), type: 'string' } },
    parse: (input): WorkAssignee | null => {
      const raw = (input as Record<string, unknown> | null)?.member;
      const member = typeof raw === 'string' && raw !== '' ? raw : self;
      return member === undefined || member === '' ? null : memberAssignee(team.actor.team, member);
    },
    /*
     * **成员身份下缺省是"本人"，不是 `self`。** `self` 在团队语境里不可归因，而
     * "这是谁的节点"是整条编排权规则的唯一判据。不接管这一档，成员的**每一次**
     * 没写 assignee 的建项都会被判越权——而它明明只是没写而已。
     * 团长那一档不接管：返回 `undefined` 就是"照旧落 `self`"。
     */
    ...(self === undefined
      ? {}
      : { fallback: (): WorkAssignee => memberAssignee(team.actor.team, self) }),
  };
}

/** 编排权闸。**判定只在 `authority.ts`**，这里只是把它接到工作项面上。 */
function teamGate(team: TeamRuntimeConfig): WorkOperationGate {
  return (operation, items) => {
    const verdict = authorize(team.actor, operation, { team: team.config, items });
    return verdict.ok ? undefined : { code: verdict.code, message: verdict.message };
  };
}

/**
 * 团队要往**工作项面**加的那两样。成员执行槽 provider 把它们与执行体原子交给 Work owner。
 *
 * 做成一个函数而不是让 provider 手拼，是因为上面那句：两样必须同进同出。
 */
export function teamWorkContribution(team: TeamRuntimeConfig): {
  readonly assignees: readonly WorkAssigneeContribution[];
  readonly gate: WorkOperationGate;
} {
  return { assignees: [teamAssignee(team)], gate: teamGate(team) };
}

/**
 * 黑板两件套 + 管理面三件套的工具贡献。
 *
 * 黑板跟着 `TEAM_CONFIG_KEY` 装，管理面跟着 `TEAM_ADMIN_CONFIG_KEY` 装，而且
 * **已经带着团队时管理面一律不装**（与 `teamPromptFlags` 的 `teamAdmin` 同一判据）：
 *
 *  - 成员改得了阵容或换得了团队，编排权就整条绕过去了。这条禁令必须是"表达不出来"，
 *    不是"提示词里说了别干"。
 *  - 团长手上有召集工具时，`64-team-admin.md` 教它何时组队、`68-team.md` 禁止它重新
 *    判断，两节同一轮进提示词必有一节是错的。团队在用户发消息前已经选定，换团队是
 *    用户在界面上做的事，不是团长的。
 */
export function teamToolExtension(): ToolExtension {
  return ({ run, config, knownToolNames }): readonly Tool[] => {
    const team = teamConfigOf(config);
    const admin = teamAdminConfigOf(config);
    const tools: Tool[] = [];
    if (team !== undefined) {
      const cursors = blackboardCursorsFor(run, team);
      tools.push(
        ...createTeamTools({
          blackboard: blackboardFor(run, team),
          actor: team.actor,
          ...(cursors === undefined ? {} : { cursors }),
        }),
      );
    }
    if (admin !== undefined && team === undefined) {
      tools.push(
        ...createTeamAdminTools({
          source: admin.teams,
          experts: run.session.workspace.experts,
          knownToolNames,
          select: admin.select,
        }),
      );
    }
    return tools;
  };
}

/**
 * 收场前把**在飞的成员**等回来。与子代理那条 `settle` 并列，理由却只对了一半。
 *
 * 正常那条路上它几乎是空操作：认领源（`memberAwareClaim`）挡在 `runTurns` 里，
 * 成员全部落终态之后它才交出空表，循环这才退出。**有牙的是别的路**——轮数预算耗尽、
 * 模型调用失败、中止信号到达，这三条都直接从 `runTurns` 返回，一次都不再问认领源。
 * 少了这一句，那三条路上的运行会在成员还在飞的时候就交出终态，而宿主收到终态就会
 * `dispose` 一切、把界面落回空闲。
 *
 * **不设人造超时**：成员有自己的轮数预算、名册有墙钟上限，用户按停会经 `cancelAll`
 * 一路传下去——三条路都会让这里解开。再叠一个墙钟只会多一种说不清的收场。
 *
 * **收尾不许把运行拖下水**：等待出问题，最多是少等一个人。
 */
async function settleMembers(members: MemberRegistry): Promise<void> {
  try {
    await members.waitFor();
  } catch {
    // 见上：把一次跑完了的运行拖成失败，比少等一个人贵得多。
  }
}

/**
 * 步首那条派发拦截器的名字。
 *
 * **导出是给用例用的**，而这句话本身要有东西守着：`test/auto-dispatch-interceptor.test.ts`
 * 断言这次装配真的交出了一条**以它为 id** 的拦截器。没有那条用例的话，这行注释就是
 * 一句谁都不会发现的假话——本仓点名过这个形状（有实现、有导出、零调用者）。
 */
export const TEAM_AUTO_DISPATCH_INTERCEPTOR_ID = 'team-auto-dispatch';

/**
 * 这一趟扫描要不要跳过用的**树指纹**。
 *
 * 只取参与派发判定的那几栏就够了吗——**不够，而且不该去猜**。`entryProblem` 会顺着
 * `dependsOn` / `required` / `waivers` / `parentId` / `parallelChildren` / `blockReason`
 * 一路问下去，挑一个子集出来等于在这里维护第二份"哪些字段影响派发"的判断，而那份判断
 * 错了不会有任何一处报错（现象是"某一次树变了却没人开工"）。
 *
 * ## 省的是什么，实测说了算
 *
 * 上一版这里写的是「整份序列化是 O(N)，而它省下的是 O(N²) 的闸门扫描加一次锁」。
 * **那句话的方向对、理由整段是反的**。本仓实测（200 项的树 + 2 万条 800B 的会话事件，
 * 真 `createLocalEventStore`）：全树跑一遍 `entryProblem` **0.25ms**、`JSON.stringify`
 * **0.07ms**，而为了拿到指纹**必须先付**的那次 `store.load()` 是 **31.5ms**
 * ——闸门扫描占整趟的**不到 1%**，把它当主项是错的。
 *
 * 真实收益只有一条，但它足够大：**树没变的那一步省掉第二次 `store.load()`**（决策必须
 * 在锁内重新读，那是 `withStoreLock` 的全部意义），也就是把这一步的代价砍掉约一半。
 * 而稳态——团长连说几句话、一个字都没改树——正是一次会话里的多数步。
 *
 * 顺带如实记一笔：派出去一项要付 5 次全量 `readState`（指纹 1 次、锁内 1 次、
 * `apply` 自己读 1 次 + 写完再读 1 次、下一步的指纹 1 次）。这一格今天不修，
 * 修它要动的是 `WorkStore` 的读缓存，不是本文件。
 */
function treeFingerprint(items: readonly WorkItem[]): string {
  return JSON.stringify(items);
}

/**
 * 一次运行上的**自动派发**，两个挂点共用的那一份。
 *
 * 两个挂点各答一个问题，缺哪个都有一整类活派不出去：
 *
 *  - **某位成员收场之后**（二期）：接上等着它的后继。这一路要**先等刚收场那一项在树上
 *    真的落了终态**——名册被划掉是成员 `finally` 的最后一句，而终态写回还要再过一次
 *    `.then` + 一次 `store.load()`；不等的话算出来的后继永远"还不就绪"，
 *    自动派发**每一次都恰好落空**且零报错（理由整段写在 `awaitTerminal`）。
 *  - **团长这一轮工具调用返回之后**（三期，见下面那条拦截器）。
 *
 * **没装工作项面就整块不装**：没有树可推，也不该有活被派出去（与 `preview.seam`
 * 那条降级同形）。
 *
 * ## 失败一律咽掉、如实说一句，而且**同一句话一次运行只说一次**
 *
 * 抛出去只会让一条已经回来的结论卡在半路，或者把一整步打死——两者都比"这一轮没自动
 * 往下推"贵得多。而**去重是三期加的**：第二个挂点每一步都跑，一块读不动的盘会让同一
 * 句话在对话里刷屏，而第二遍之后用户读到的信息一个字都没增加
 * （`rules/user-facing-copy.md`：第三段要指得到、点得着，刷屏指不到任何新东西）。
 *
 * **去重按消息文本，不是按"报过没有"。** 后者写起来省一行，代价是第二种故障从此
 * 永远说不出口：专家名拼错报了一句（用户去改配置）→ 改好继续 → 稍后盘写不动，
 * `store.apply` 每一次都失败而**一个字都不报**，现象是"团队安静地停了"。
 * 不同的故障要说出口，同一个故障不该说两遍——这两件事都要，而一个 `Set` 就够。
 * 去重是**按运行**的：这一层闭包随运行一起被回收。
 */
function autoDispatcherFor(
  run: RunContext,
  config: TeamHostConfig,
  team: TeamRuntimeConfig,
  members: MemberRegistry,
): {
  readonly onSettled: MemberSettledHook | undefined;
  readonly interceptor: RunInterceptor | undefined;
} {
  const store = workStoreFor(run, config);
  if (store === undefined) {
    return { onSettled: undefined, interceptor: undefined };
  }
  const roster = team.config.members.map((one) => one.name);
  const said = new Set<string>();
  /** 说一句，**同一句一次运行只说一次**（去重按文本，理由见上）。 */
  const say = (message: string): void => {
    if (said.has(message)) {
      return;
    }
    said.add(message);
    config.events?.({
      type: 'notice',
      level: 'warn',
      code: TEAM_AUTO_DISPATCH_FAILED_CODE,
      message,
    });
  };
  const complain = (error: unknown): void => {
    say(autoDispatchFailedMessage(error));
  };
  /**
   * 跑一趟；**交出真的被推进去的那些**，没跑成时交出 `undefined`。
   *
   * `undefined` 有两个来源，两者对上层是同一个意思——**这一趟的结论不足以坐实"树没变"**：
   * 抛了（已经说过一句），或者写入被树拒了（同样说了一句）。两者都必须让下一步重新扫，
   * 否则一次故障之后这条路会把自己永久关掉。
   *
   * **开头先问中止**（`auto-dispatch.ts` 文件头第 5 条）：中止到达之后整趟不做。
   * 少了这一句，用户按停会变成"再等一位成员跑最多 30 分钟"。
   */
  const pass = async (
    settled: readonly TerminalWaitTarget[],
  ): Promise<readonly WorkId[] | undefined> => {
    if (run.signal.aborted) {
      return undefined;
    }
    let rejected = false;
    try {
      if (settled.length > 0) {
        await awaitTerminal(store, settled);
      }
      const dispatched = await autoDispatchReady({
        store,
        roster,
        inFlight: () => members.inFlight(),
        signal: run.signal,
        onRejected: (_item, rejection): void => {
          rejected = true;
          say(autoDispatchRejectedMessage(rejection.code, rejection.message));
        },
      });
      return rejected ? undefined : dispatched;
    } catch (error) {
      complain(error);
      return undefined;
    }
  };
  return {
    onSettled: async (settled): Promise<void> => {
      await pass(settled.map((one) => ({ workId: one.workId, member: one.member })));
    },
    interceptor: stepwiseInterceptor(run, team, stepwisePass(store, pass, complain)),
  };
}

/**
 * 步首那一趟：**树没动过就整趟跳过**。
 *
 * 步首挂点每一步都跑，而一次派发要 `store.load()` 加一轮 O(N²) 的闸门扫描
 * （`pick` 对每一项问一遍名额、必经、前置）。团长连说几句话、一个字都没改树的那些步，
 * 每一步都白扫一遍整棵树。判据与 `@topos/plugin-work` 的每步注入同形——**内容变没变**。
 *
 * ## 两处讲究
 *
 *  1. **只在"这一趟什么都没派出去"时才记下指纹。** 派出去了的话树已经被自己改过，
 *     手里这份指纹是**改之前**的那一份，记下它等于用旧照片认新树。留空即下一步再扫
 *     一遍，那一遍会发现没得可派，然后才把指纹坐实。多扫一遍换一个不会说错话的判据。
 *  2. **出错时不记**（`pass` 交出 `undefined`）：一次读不动盘之后把树认成"没变过"，
 *     等于让这条路自己关掉自己。
 *
 * ## 代价如实说
 *
 * 树**变了**的那一步会多读一次盘（这里一次、锁里一次）——决策必须在锁内重新读，
 * 那是 `withStoreLock` 的全部意义。稳态（树没动）省掉的是一次读盘加整轮扫描，
 * 而稳态才是一次会话里的多数步。
 */
function stepwisePass(
  store: WorkStore,
  pass: (settled: readonly TerminalWaitTarget[]) => Promise<readonly WorkId[] | undefined>,
  complain: (error: unknown) => void,
): () => Promise<void> {
  let quiet: string | undefined;
  return async (): Promise<void> => {
    let print: string;
    try {
      print = treeFingerprint(await store.load());
    } catch (error) {
      complain(error);
      return;
    }
    if (print === quiet) {
      return;
    }
    const dispatched = await pass([]);
    quiet = dispatched?.length === 0 ? print : undefined;
  };
}

/**
 * **第二个挂点：团长这一轮工具调用返回之后，再跑一遍派发**（三期，D5）。
 *
 * ## 为什么必须有第二个
 *
 * 唯一的那个挂点是"某位成员收场之后"。于是团长一口气建完三项之后**一个人都不会动**
 * ——要等到某个已经在跑的人收场才轮得到第一位，而团长这一轮里根本没有人在跑，
 * 那一刻永远不会到来。这正是 proposal 第三层描述的现象。
 *
 * ## 为什么落在步首，不落在 `store.apply` 里面
 *
 * 在 apply 里递归派发会把一次写入变成一串写入，而 `withStoreLock` 罩不住那种重入
 * ——它锁的是"读 → 挑 → 写"整段，不是单次 apply。步首（`agent/pre-step`）同时满足
 * 另外两条：它在**上一步的工具调用全部返回之后**（工具执行完才轮到下一步），
 * 且此刻不在任何锁里。
 *
 * ## 四条落地上的讲究
 *
 *  1. **认自己那次运行**（`payload.runId`）。拦截器挂在**进程级**总线上，不认的话，
 *     另一次并发运行的每一步都会替本运行跑一遍派发。与 `@topos/plugin-work` 的每步
 *     注入同一条纪律。
 *  2. **成员那一路一条都不装**（`actor.role === 'member'`）。成员运行会顺着配置继承
 *     到同一个名册池子与同一棵树，装上去等于让成员替团长派活——而「成员不许派活」
 *     是编排权的硬规矩。收场钩子那一路靠"成员会话上的名册恒为空"在结构上成立，
 *     步首这一路没有那份结构保障，**只能显式挡**。
 *  3. **本次运行已经被掐就整趟不做**。它与 `pass` 里那一句**不重复**：这一句挡在指纹
 *     之前（省掉一次读盘），那一句挡的是收场钩子那条路——两条路各有各的入口。
 *  4. **没装工作项面就整块不装**：没有树可推，也不该有活被派出去。
 *     **它今天还兼着挡另一样，而这件事是借来的、不是设计出来的**：团长派出去的
 *     **子代理**运行照样继承 `TEAM_CONFIG_KEY`、`actor.role` 也仍然是 `leader`，
 *     上面那道成员闸拦不住它；真正拦住它的是 `@topos/plugin-subagent` 的
 *     `child.ts` 在造派生配置时把 `WORK_CONFIG_KEY` 整个剥掉，于是这里
 *     `store === undefined` 早退。**那是别人家的一条策略**——`child.ts` 哪天改成
 *     给子代理留一份工作项面，这条路就会静默地让子代理替团长派活，而本文件
 *     不会有任何一处报错。
 *
 * ## 如实说的一处滞后
 *
 * 座次在插件区间（100），而每步注入坐在 30——**注入排在本条之前**。于是本步刚被派
 * 出去的那几项，模型在**这一步**看到的仍是 `pending`，要下一步才刷新。不为它去核心
 * 那张公示表上要一个座位，是因为那张表是**跨包次序**的唯一出处，而这条滞后只影响
 * 一屏文字的新鲜度，不影响任何判定（工作项视图按内容指纹幂等，下一步照常刷新）。
 */
function stepwiseInterceptor(
  run: RunContext,
  team: TeamRuntimeConfig,
  pass: () => Promise<void>,
): RunInterceptor | undefined {
  if (team.actor.role === 'member') {
    return undefined;
  }
  return {
    id: TEAM_AUTO_DISPATCH_INTERCEPTOR_ID,
    order: PLUGIN_INTERCEPTOR_ORDER_RANGE.min,
    attach: (): Disposer =>
      run.session.workspace.process.registry.events.use(AGENT_PRE_STEP, async (payload, next) => {
        /*
         * **不是自己那一步、或者自己已经被掐了，一律早退**——早退发生在指纹那一步
         * **之前**，因此这两种情形一次盘都不读。中止那一档的理由见
         * `auto-dispatch.ts` 文件头第 5 条：按停之后每多派一个人，收场就要多等一个
         * 墙钟上限。
         */
        if (payload.runId !== run.runId || run.signal.aborted) {
          return next();
        }
        await pass();
        return next();
      }),
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 成员那条认领源与收场等待，外加**收场之后的自动派发**。
 *
 * **名册按本次运行所在的会话取**：团长自己那条会话上有人在飞，成员与子代理各自的
 * 会话上一个都没有（它们跑在派生出来的会话里）。于是"派生运行不许继承在飞名单"
 * 这条禁令在结构上成立，不必再靠两行 `members: undefined`（见文件头）。
 *
 * 自动派发跟着同一条判据落地：成员自己那条会话上的名册永远是空的，
 * `claimSettled()` 立刻交空表，那条钩子**一次都不会被叫到**——「成员不许派活」这条
 * 编排权规矩因此在结构上成立，不必再加一道读 `actor.role` 的判断。
 */
export function teamAgentExtension(
  scopedMembers?: (run: RunContext) => MemberRegistry | undefined,
): AgentExtension {
  return ({ run, config }) => {
    const team = teamConfigOf(config);
    const pool = team?.members;
    const members = scopedMembers?.(run) ?? pool?.of(run.session.sessionId);
    if (team === undefined || members === undefined) {
      return undefined;
    }
    /*
     * **松开上一次按停留下的关停闩**（`member-registry.ts` 的关停闩一节）。
     *
     * 落点是这里而不是别处：名册按**会话**索引、活得比一次运行长，而闩说的是"上一次
     * 按停之后别再起新的人"。那条禁令的有效期恰好是**到下一次运行开始为止**——而
     * 这个函数就是"这条会话上又装配了一次新运行"唯一的、两个组合根共用的那一刻。
     *
     * 如实说它挡不住什么：插队（`abortCurrentRun` 之后紧接着起下一轮）时，上一轮
     * 那几个还在路上的派发可能落在新一轮松闩之后。那时新一轮确实在跑，派出去的人
     * 也确实归它管，因此这不是同一个坏结局。
     */
    members.reopen();
    const dispatcher = autoDispatcherFor(run, config, team, members);
    return {
      ...(dispatcher.interceptor === undefined ? {} : { interceptors: [dispatcher.interceptor] }),
      claim: (base) => memberAwareClaim(base, members, dispatcher.onSettled),
      settle: () => settleMembers(members),
    };
  };
}

/**
 * 本包自带的提示词节所在目录（`64-team-admin.md` / `68-team.md`）。
 *
 * 从本模块位置回推包根：`src/` 与 `dist/` 到包根都是一级，源码跑测试与产物跑生产
 * 因此指向同一个 `prompts/`。
 */
export const TEAM_PROMPTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'prompts',
);

/**
 * 直接交给 `WorkspaceConfig.promptDirs` 的那一项。
 *
 * **`origin` 必须是 `plugin`**：缺省是核心来源，而核心来源允许的区间是 [0, 99]——
 * 忘了这个字段，本包的节会被照单收下并插到安全约束节**之前**，且没有任何一处报错。
 */
export function teamPromptDir(): { readonly dir: string; readonly origin: SectionOrigin } {
  return { dir: TEAM_PROMPTS_DIR, origin: { kind: 'plugin', plugin: TEAM_PLUGIN_ID } };
}

/**
 * 本包四个提示词标志的**唯一翻译处**，与 core 的 `promptFlagsOf` 同一形态。
 *
 * 管理面那一条的条件与团队**相反**——与 `teamToolExtension` 里那道装配条件逐字同义。
 * 让组合根各写一遍的话，"提示词里教它召集团队、工具表里没有那个工具"这种形态迟早出现，
 * 而它不报错。三个角色标志（团长 / 成员 / 管理面）**任意两个不同时为真**，
 * `test/runtime-prompt-flags.test.ts` 钉着这条。
 */
export function teamPromptFlags(config: TeamHostConfig): Readonly<Record<string, boolean>> {
  const team = teamConfigOf(config);
  const member = team?.actor?.role === 'member';
  const leader = team !== undefined && !member;
  return {
    /*
     * 同一次运行只许进一份角色说明。旧实现只问「有没有团队」，于是成员也会收到整段
     * 团长调度手册；它看见 work_create、再看自己工具表里没有，便把一次已经成功的
     * 派发误报成「没有经过正式流程」。角色是运行时事实，用互斥标志表达，不猜自然语言。
     */
    [TEAM_PROMPT_FLAG]: leader,
    [TEAM_MEMBER_PROMPT_FLAG]: team !== undefined && member,
    [TEAM_ADMIN_PROMPT_FLAG]: teamAdminConfigOf(config) !== undefined && team === undefined,
    [TEAM_SUBAGENT_PROMPT_FLAG]: leader && config.extensions?.[SUBAGENT_CONFIG_KEY] !== undefined,
  };
}

/**
 * 本包提示词**变量**的唯一翻译处（团队四个 + 管理面两个），走 `promptContext.vars` 递进去。
 *
 * 它们此前在 core 的 `PROMPT_VAR_NAMES` 闭集里（`teamName` / `teamCharter` /
 * `teamMembers`），而核心那份产出会**压掉**插件递进来的真值——现象是"选了团队但它
 * 没照团队的方式干活"，且零报错。搬走时那三行从闭集里删掉，编译器逼着把
 * `promptVarsOf` 里那三行产出一起删；重名闸（`assertNoShadowedVars`）保证核心不会
 * 再拿一个空串把这里的真值顶掉。
 */
export function teamPromptVarsOf(config: TeamHostConfig): Readonly<Record<string, string>> {
  const team = teamConfigOf(config);
  return {
    ...teamPromptVars(team?.config, team?.memberRuntimes ?? {}),
    ...teamAdminPromptVars(teamAdminConfigOf(config)?.roster),
  };
}

export { MEMBER_ASSIGNEE_KIND };

/**
 * 组合根 · **团队成员的执行体**：把一条"指派给某成员"的工作项变成一次真的在跑的运行。
 *
 * 在这之前 `role: 'member'` 全仓只出现在测试里——`TEAM.md` 里那份成员名单是纯配置，
 * **没有任何生产路径会以成员身份起一次运行**。于是一个激活的团队实际给到的只有
 * 团章、黑板与编排权闸门，而"成员"这个词在运行时不指任何东西。
 *
 * ## 与子代理共用什么、不共用什么
 *
 * 共用的是**执行的骨架**：自己的会话日志（上下文防火墙的物理形态）、按配置裁的工具面、
 * 由配置决定的文件效果模式。三条的理由与 `composition/subagent.ts` 逐字相同。
 *
 * 不共用的是**身份与回流**：
 *
 *  - 身份注入的是 `role: 'member'`，编排权闸门（`team/authority.ts`）与团章提示词节
 *    都靠它。团长那一份权限绝不能漏给成员——它能在任意层级建项并指派给任意人。
 *  - **结论只走黑板**，不走子代理那个收件箱。收件箱是一条父子直连的通道，成员的结论
 *    经它直接落进团长的上下文，那与"直接对话"只差一个名字；而一旦它在，下一步自然是
 *    "能不能让成员之间也用它"，n² 那条裁决从这里开始漏。
 *
 * ## 中间过程一条都不上线
 *
 * 与子代理同一条裁决，且在这一侧**更硬**：团长在标了 `parallelChildren` 的父项下同时
 * 派活，成员并发是常态而不是特例——把它们的 `message.delta` 搬上父运行的帧流，
 * 「同一通道任一时刻至多一个未结束文本段」当场破掉。成员那三帧（起 / 状态 / 结论）
 * 是**结局**，不是过程。
 */
import {
  assertActive,
  beginRun,
  createAgent,
  openSessionContext,
  resolveExpert,
  whitelistToolNamesOf,
  type AgentConfig,
  type AgentEventSink,
  type ExpertSource,
  type ResolvedExpert,
  type RunContext,
  type Tool,
} from '@topos/core';
import { lastAssistantText } from '@topos/core/extension';
import { derivedSessionIdOf, parseDerivedSessionId } from '@topos/core/protocol';
import {
  WORK_CATALOG_PROMPT_FLAG,
  WORK_TOOL_NAMES,
  workStoreFor,
  type WorkId,
  type WorkItem,
} from '@topos/plugin-work';

import {
  memberFrameOf,
  memberProgressEvent,
  memberReportEvent,
  memberStartedEvent,
  memberStatusEvent,
  type MemberExecutionRuntime,
  type MemberTerminalStatus,
} from './protocol/member-frames.js';
import {
  SUBAGENT_CONFIG_KEY,
  SUBAGENT_ASK_PROMPT_FLAG,
  SUBAGENT_PROMPT_FLAG,
  SUBAGENT_TOOL_NAMES,
} from '@topos/plugin-subagent';

import { TEAM_ADMIN_TOOL_NAMES } from './admin-tools.js';
import { sameTeamWorkAttempt } from './work-attempt.js';
import { memberActivityFrameOf } from './member-activity.js';
import { memberBoardBody, memberFailureReason } from './member-failure.js';
import type { MemberRuntimeActivityEntry } from './member-runtimes.js';
import type { MemberRegistry } from './member-registry.js';
import {
  blackboardFor,
  teamConfigOf,
  TEAM_CONFIG_KEY,
  teamPromptFlags,
  type TeamRuntimeConfig,
} from './runtime.js';
import { TEAM_TOOL_NAMES } from './tools.js';
import { memberParamsOf, type TeamMember } from './types.js';

/**
 * 本插件登记的派生会话记号（与 `package.json` 的 `toposPlugin.declares.derivedSessions`
 * 一致，由用例逐字比对）。成员会话是**一种派生会话**，标识由平台的 `derivedSessionIdOf`
 * 生成（design §23.10）；宿主按目录把这个记号归给本插件，不再 import 本包去认成员会话。
 * 与子代理的记号分开：两者的日志住在同一个会话目录里，任何一处"把这个目录列出来"的地方
 * 都要分得清它们不是用户开的对话。
 */
export const MEMBER_SESSION_MARK = 'member';

/**
 * 会话标识的字符集是**封闭的**：`[A-Za-z0-9][A-Za-z0-9._-]{0,127}`（`session/log.ts`）。
 * 而成员名与工作项标识都是人 / 模型给的，可以是任何东西——包自带的
 * `research-brief` 团队的成员就叫「调研 / 核查 / 撰稿 / 审阅」。直接拼进去的话，
 * **每一个中文名的团队一起进不来**，而失败发生在开日志那一刻，离"派了个活"很远。
 *
 * 因此逐字节转义：允许的字符原样留，其余写成 `-<两位十六进制>`。**`-` 自己也转义**，
 * 否则 `a-b` 与 `a` + 转义出来的 `-62` 会撞成同一个标识——而撞了就是两个成员共用
 * 一份日志，上下文防火墙当场没了。英文名照旧可读（`writer` → `writer`），
 * 中文名变成十六进制但仍然唯一；"这条日志是谁的"由 `member.started` 事件回答，
 * 那本来就是它该在的地方。
 */
function safeSegment(value: string): string {
  return [...new TextEncoder().encode(value)]
    .map((byte) => {
      const char = String.fromCharCode(byte);
      return /[A-Za-z0-9._]/.test(char) ? char : `-${byte.toString(16).padStart(2, '0')}`;
    })
    .join('');
}

/**
 * 成员会话标识：从成员名与工作项派生，两者都逐字节转义过（见 `safeSegment`），以 `.` 相连
 * 作本地标识。转义段是 `-` 加两位十六进制，永远拼不出 `--`，也拼不出合文法的记号。
 */
export function memberSessionIdOf(parentSessionId: string, member: string, workId: string): string {
  return derivedSessionIdOf(
    parentSessionId,
    MEMBER_SESSION_MARK,
    `${safeSegment(member)}.${safeSegment(workId)}`,
  );
}

/** 这条会话**是不是某个成员的**（最外一层派生出自本插件）。判的是格式，两侧都得有东西。 */
export function isMemberSessionId(sessionId: string): boolean {
  return parseDerivedSessionId(sessionId)?.mark === MEMBER_SESSION_MARK;
}

export interface MemberExecution {
  /** 只承诺**收场**，不承诺成功。 */
  readonly done: Promise<MemberOutcome>;
  /** 这次运行**装了什么**。转出来是为了让"成员拿不到哪些工具"这条性质断言得到。 */
  readonly tools: readonly Tool[];
  readonly config: AgentConfig;
}

export interface MemberOutcome {
  readonly sessionId: string;
  readonly status: MemberTerminalStatus;
  readonly summary: string;
  readonly reason?: string | undefined;
}

export interface MemberStartOptions {
  /** 宿主可见事件的出口。**成员那三帧走它**，中间过程一条都不走。 */
  readonly emit: AgentEventSink;
}

/**
 * **异步**：起一个成员之前要先把它的专家解析出来（工具面按白名单裁）。
 *
 * 返回的 promise 只表示"**起没起来**"——与 `work/executors.ts` 的执行体契约一字不差。
 * 专家名拼错、配置坏掉都在这里变成一次拒绝，而不是一条永远停在进行中的项。
 */
export type MemberStarter = (
  item: WorkItem,
  options: MemberStartOptions,
) => Promise<MemberExecution>;

export interface MemberStarterOptions {
  /**
   * 会话级的在飞成员名册。**必填**：中止信号由它给。
   *
   * 做成必填而不是可缺省，是因为缺省的唯一可能实现是"退回接父运行的信号"——
   * 而那正是本轮要根治的那个 bug（团长一收场，在飞的成员当场被掐）。
   */
  readonly members: MemberRegistry;
  /**
   * 团长**实际装着的**那批工具。专家白名单拿它当裁剪源。
   *
   * 与子代理那条路（`subagent-suite.ts` 的 `inheritedTools`）同一形状、同一理由：
   * 不交这一份，白名单就是空转——实测过成员的形态，只读成员端着全套 17 个工具，
   * 含 `Write` / `Edit` / `artifact_publish`，相对团长只少三个 `subagent_*`。
   */
  readonly inheritedTools?: readonly Tool[] | undefined;
  /**
   * 按成员名取那位专家的来源。**必填**，而这一条是被一次实测的失败逼出来的。
   *
   * 它此前是 `parent.session.workspace.experts`——**工作区那一层**，也就是
   * `<ws>/experts/` 盖过用户级、盖过 core 自带的那八份。它**不含插件与专家包贡献的
   * 那些**（那一层由组合根用 `expertsWithPlugins` 叠在最下面）。
   *
   * 随仓预制的专家团搬进专家包之后，这个洞当场现形：团队的成员表写的是
   * `requirement-analyst`（清单 `teamInfo.memberAgents` 点名的那一位），而它只存在于
   * 包贡献的那一层。实测拿到的是一条 `WORK_DISPATCH` 通知——
   * 「没有名为 requirement-analyst 的专家；可选：architect / chief-editor / …」，
   * 那份「可选」清单正好是 core 自带的八份。**装配那一侧的
   * `assertTeamMembersExist` 用的是叠好的那一份，这里用的是另一份**，
   * 于是「这个成员存不存在」在一次运行里有两个答案，而它们只在派活那一刻才对上。
   *
   * 做成必填而不是"缺省回退到工作区那一层"：缺省就是把这个洞原样留着，
   * 而它的现象是**那条项停在进行中**，界面上什么都不说。
   */
  readonly experts: ExpertSource;
  /**
   * 外部运行方式的执行入口（本插件的 `node/member-delegates.ts`）。返回 `undefined` 即在本进程里
   * 按专家跑。第二个参数是团长这一轮的装配（执行入口据它取成员运行时槽）。
   */
  readonly delegate?:
    ((member: TeamMember, parent: AgentConfig) => Promise<MemberDelegate | undefined>) | undefined;
  /**
   * 这位成员实际采用的执行环境。外部 delegate 自带的身份优先；这一口用于没有
   * delegate 对象元数据的宿主，并让启动事件仍能留下可审计事实。
   */
  readonly execution?: ((member: TeamMember) => Promise<MemberExecutionRuntime>) | undefined;
  /** 追加到工作项之前的 Agent 工作约定；它会与任务一起写入成员会话日志。 */
  readonly instructions?: ((member: TeamMember) => Promise<string | undefined>) | undefined;
  /**
   * **按沙箱权限档位授权给成员的额外可写根**，绝对路径。
   *
   * ## 为什么必须有这个口子
   *
   * 实测事故：一队人做调研，两位成员的产出被截断、工作项落 `failed`。根因不只是模型的
   * 输出上限——**成员手里根本没有产出的通道**。它的工具面是只读那一套加黑板读写，
   * 而 `writable` 缺省为假、沙箱是 `read-only`。于是一份长报告只有一条路能回来：
   * 塞进模型的输出（写黑板、或由 `lastAssistantText` 取最后一段），而两处都受单次输出
   * 上限管，长产出必然在半路断掉。
   *
   * ## 为什么不是把成员改成可写
   *
   * `expert-package-defaults.ts` 那条裁决不该动：默认给写入的失败**看不见**——多改掉的
   * 文件不会有任何提示，而那份配置来自一个第三方包。而「只读」的本意是**不许改别人的
   * 东西**，不是**不许产出**。交付与它正交：落点由运行时决定（模型碰不到路径）、名字过
   * 两道闸、内容进的是内容寻址的资料库。
   *
   * 因此走 `extraWritableRoots`——`exec/sandbox.ts` 的 `writableRootsFor` 明写「两种模式
   * 都再加上策略**显式列名**的额外可写根」，`read-only` 也不例外。这正是那个机制存在的
   * 理由，不是给沙箱开后门。
   *
   * ## 来源
   *
   * 启用的 owner 只声明可移植的相对落点，平台聚合、校验后由组合根按工作区物化为绝对
   * 路径。组合根不识别 owner，也不解释目录语义；本包只按成员沙箱模式选择对应档位。
   *
   * **不给就一个根都不开**（fail-closed）：缺省给交付目录的实现，会在任何一个忘了接线的
   * 宿主上悄悄放开一个可写根。
   *
   * ## 边界
   *
   *  1. **它同时是 `Bash` 的可写根**（`AgentConfig.extraWritableRoots` 那段写着「`Bash`
   *     里的 `rm` 走的是 `extraWritableRoots`」）。于是一个只读成员的 `rm -rf` 够得着
   *     交付目录，而那是**整个工作区、跨会话共享**的——它删得掉团长、别的成员与历史
   *     会话的产出。已发布的那些在内容寻址的资料库里有快照、捞得回来；**用户自己放进
   *     交付目录的文件与整个草稿目录捞不回来**。
   *  2. owner 落点在组合根创建后先 realpath 并验证仍位于工作区；逃逸软链不会进入任一
   *     档位。
   *  3. 非 Windows 的平台缺省根只进入工作区写入档。只读成员只取得 owner 落点，不会
   *     因工作区位于 `$HOME` 下而继承整个主目录。
   *
   * 两档由组合根一次算出，成员只按自己的沙箱模式选择，不能退回单数组。
   */
  readonly extraWritableRootsByMode?:
    | {
        readonly readOnly: readonly string[];
        readonly workspaceWrite: readonly string[];
        readonly workspaceRootIdentity?: string | undefined;
      }
    | undefined;
}

export interface MemberDelegateInput {
  readonly task: string;
  readonly signal: AbortSignal;
  readonly member: TeamMember;
  readonly workItemId: string;
  /**
   * 外部 Agent **还在跑的时候**报一句它此刻在做什么。
   *
   * 可选是有意的：一个不认识自家进度形状的宿主（或一个只回一句话的远程服务）不给即可，
   * 行为一字不变——回到"只有一条运行光带"的旧形态。
   *
   * 这一口**不与「中间过程一条都不上线」冲突**：那条裁决禁的是把成员的
   * `message.delta` / 工具帧搬上父运行的通道（并发成员会当场破掉"至多一个未结束文本段"），
   * 而这里过去的是一句自成一体的短句，且它不进团长的上下文、不进黑板。
   */
  readonly onProgress?: ((note: string) => void) | undefined;
  /**
   * 外部运行时交回的结构化过程条目（执行导轨 B1）：只并进这位成员这一项上的那张卡，不进黑板、
   * 不进团长的上下文、不作为原始帧上线。
   */
  readonly onActivity?: ((entry: MemberRuntimeActivityEntry) => void) | undefined;
}

export interface MemberDelegate {
  (input: MemberDelegateInput): Promise<string>;
  /** 与这一个可调用执行体绑定，避免“记录的是甲、实际调用的是乙”。 */
  readonly execution?: MemberExecutionRuntime;
  /** 本机执行时它在哪个目录里干活（成员卡抬头那一格）；不在本机即缺席。 */
  readonly project?: string | undefined;
}

/**
 * 交给外部进程去跑的成员，**它在 Topos 这一侧的"专家"是什么**。
 *
 * 答案是"几乎什么都不是"：工具面为空、描述从成员条目上取。这不是降级，是如实——
 * 外部 Agent 的能力边界由它自己的进程决定，Topos 这一侧写下来的任何一份工具表都是
 * 虚构的。留一份空表比留一份假表好：假表**唯一**的真实后果就是让分发起不来。
 *
 * `mode` 仍按成员的 `writable` 给。它在这条路上也不决定沙箱——外部进程不跑在这次
 * 装配的沙箱里——但让它与 `memberAgentConfig` 算出来的 `deploymentMode` 保持一致，
 * 好过在两处各写一个值。真正把写权限传出去的是 `MemberDelegateInput.member.writable`
 * （`agent-delegate.ts` 据它选 `--permission-mode` / `-s`）。
 */
function externalExpertOf(member: TeamMember): ResolvedExpert {
  return Object.freeze({
    name: member.expert,
    description: member.name,
    toolNames: [] as readonly string[],
    tier: 'balanced' as const,
    mode: member.writable === true ? ('workspace-write' as const) : ('read-only' as const),
  });
}

/**
 * 起跑前要先备齐的那两样：**外部执行入口**，以及**这次运行按哪份专家配置装**。
 *
 * ## 顺序是要害
 *
 * 先问有没有外部入口，**再**决定要不要解析专家。反过来的后果实测过：一位跑本机
 * `claude -p` 的成员，它的专家资产上那份工具表对它**一个字都不起作用**（外部进程带的
 * 是它自己的工具面），可那份表里随便一个本次装配没注册的名字，都会让 `resolveExpert`
 * 当场抛出——两条成员工作项建出来即 `failed`，团长只看到一句"失败"，用户屏幕上连一张
 * 卡都没有。**一份虚构的清单不该是一道真的门禁。**
 *
 * 反过来那一半原样保留：**没有外部入口时这道门禁必须还在**。那时工具表是真的，拼错
 * 一个名字的后果是一位成员端着被悄悄砍掉一半的能力开跑，而配置看起来完好无损。
 *
 * ## 为什么专家在这里解析，不在 `memberAgentConfig` 里
 *
 * 那是一个纯函数（"只读成员在可写的团长运行里仍然只读"这条性质要能被真的断言到），
 * 而解析要读盘。解析失败一路抛出去，由执行体那一侧翻成一次 `start-failed`——一条从来
 * 没跑起来的项不该停在进行中。
 */
async function entryOf(
  base: AgentConfig,
  member: TeamMember,
  options: MemberStarterOptions,
): Promise<{ delegate: MemberDelegate | undefined; expert: ResolvedExpert }> {
  const delegate = await options.delegate?.(member, base);
  if (delegate !== undefined) {
    return { delegate, expert: externalExpertOf(member) };
  }
  const expert = await resolveExpert({
    name: member.expert,
    // **叠好的那一份**，由装配点交下来（见 `MemberStarterOptions.experts`）：
    // 工作区那一层不含插件与专家包贡献的成员，而团队的成员表正是从那里来的。
    source: options.experts,
    knownToolNames: [
      ...whitelistToolNamesOf(options.inheritedTools ?? base.tools ?? []),
      ...MEMBER_BANNED_TOOL_NAMES,
    ],
  });
  return { delegate: undefined, expert };
}

async function executionFor(
  delegate: MemberDelegate | undefined,
  member: TeamMember,
  configured: MemberStarterOptions['execution'],
): Promise<MemberExecutionRuntime> {
  return delegate?.execution ?? (await configured?.(member)) ?? { kind: 'topos' };
}

/**
 * 成员**永远拿得到**的那几个工具，不受专家白名单裁剪。
 *
 * **点名的豁免，且只此一处**。
 * 理由不是"黑板很重要"，而是**专家没有办法安全地声明它**：黑板两件套只在
 * `config.team !== undefined` 时才注册（`composition/tools.ts` 的 `teamTools`），
 * 而 `resolveExpertConfig` 对未注册的工具名是**抛错**不是过滤——一份写了
 * `blackboard_read` 的专家配置，在任何单人会话里当场解析失败，于是它同时也当不成
 * 子代理的专家。裁掉它则是另一种坏：成员看不到团长留在黑板上的共同前提，
 * 而那是他除团章与任务说明之外唯一查得到的东西（`prompts/35-team.md`）。
 */
const MEMBER_ALWAYS_TOOL_NAMES: readonly string[] = TEAM_TOOL_NAMES;

/**
 * 成员**无论白名单怎么写都拿不到**的名字：子代理三件套与管理面三件套（理由见
 * `memberAgentConfig` 里 `banned` 那一段）。解析白名单时把它们算作"认得的名字"：一份
 * 写了 `team_start` 的专家配置（管理面在没有团队的那一轮确实造得出来）在这里被剔掉，
 * 而不是因为团长手上没有这件工具就整个起不来。
 */
const MEMBER_BANNED_TOOL_NAMES: readonly string[] = [
  ...SUBAGENT_TOOL_NAMES,
  ...TEAM_ADMIN_TOOL_NAMES,
];

/**
 * 成员的 agent 配置：**由成员条目与它的专家决定的那几件事逐条覆盖基础配置**。
 *
 * 抽成纯函数是为了它能被真的断言到——留在闭包里，"只读成员在可写的团长运行里仍然只读"
 * 这条性质就只能靠"我传了什么"来间接推断，而那种断言永远不会红。
 *
 * 第四个参数**只收 `extraWritableRootsByMode` 这一格**，不收整份 `MemberStarterOptions`。
 * 它曾经是整份，而里面的 `inheritedTools` 正是「派生运行端着团长那批工具对象」那个
 * 旧形状的入口；那一刀删掉之后，这里收窄成 `Pick`，于是旧形状要复活就得先改签名，
 * 藏不住（`test/member-blackboard-identity.test.ts` 的区分力就建在这句上）。
 *
 * **收窄只挡住"读"，挡住"传"靠的是唯一那个生产调用点显式取一格**（`createMemberStarter`
 * 里那一处，理由写在那儿）。两件事都要有：只收窄类型的话，实参仍然是整份，
 * 那批工具对象已经在函数里了，加回 `Pick` 的联合只需要改一个词。
 */
export function memberAgentConfig(
  base: AgentConfig,
  member: TeamMember,
  expert: ResolvedExpert,
  options: Pick<MemberStarterOptions, 'extraWritableRootsByMode'>,
): AgentConfig {
  /*
   * **子代理那三个名字从白名单里剔掉**，与下面删掉子代理配置键是同一条禁令的两半。
   *
   * 只删配置键不够，而这一条是搬家时用例逼出来的：`tools` 交下去的是**团长实际装着的
   * 那批工具对象**按白名单裁的结果，于是一个白名单里写了 `subagent_start` 的专家，
   * 会把团长那个**已经造好的**工具对象原样带进成员的工具表——那时配置键删没删都不管用，
   * 因为它根本不需要再装一次。
   *
   * 这个洞在外置之前就在（那时 `memberOf` 只挡"再装一份 suite"），只是没有任何用例
   * 站在这个角度问过。剔名字这一刀把禁令补成"表达不出来"：成员的工具表里没有它，
   * 提示词里怎么说都没用。
   *
   * **管理面三件套走同一条路，理由更硬。** 裁决原话是「不给 `subagent_*`，也不给
   * `team_start` / `team_create`——一个成员改得了阵容，编排权就绕过去了」
   * （`topos-team-runtime/proposal.md`），而此前只剔了 `subagent_*`。
   * 那半条禁令由 `teamToolExtension` 的 `actor.role !== 'member'` 守着，它挡的是
   * "再装一份"——**挡不住这里**：`tools` 交下去的是团长**已经造好的**那批对象，
   * 成员根本不需要再装一次。缺口是模型自己就能捅开的：`expert_create` 的白名单只要求
   * 是本次装配已注册工具的子集，而团长手上正好有这三件套，于是"建一个白名单里写着
   * `team_start` 的专家、把它写进成员表"是一条完整的绕行路。实测的成员工具表是
   * `Read,team_start,team_create,expert_create,blackboard_write,blackboard_read`。
   */
  const banned = new Set<string>(MEMBER_BANNED_TOOL_NAMES);
  const allowed = [
    ...expert.toolNames,
    ...MEMBER_ALWAYS_TOOL_NAMES.filter((name) => !expert.toolNames.includes(name)),
  ].filter((name) => !banned.has(name));
  const extensions = memberExtensions(base, member.name);
  return {
    ...base,
    /*
     * **在飞名册不必在这里清。**
     *
     * 它此前是 `members: undefined` 一行：团长那份名册顺着 `...base` 传下来，成员自己的
     * 运行也会「等成员都回来再收场」——而在飞名单里恰恰有它自己，当场死锁。
     *
     * 配置里现在放的是**按会话取的池子**而不是取好的那一份，而成员跑在自己的会话上
     * （`memberSessionIdOf`），取到的必然是一份空名册。于是这条禁令从"记得清掉"变成
     * **结构上不可能发生**（论证写在 `runtime.ts` 的文件头）。
     */
    /*
     * **事件出口掐掉**。`...base` 会把团长的 `events` 一并带过来，于是成员的每一条
     * `message.delta` / `tool.*` 都以父会话的身份发出去——那正是上面那条裁决禁止的事。
     * 成员的三帧由本模块**显式**发，不走这个口子。
     */
    events: undefined,
    /*
     * **缺省不可写**，与子代理同一条理由：写权限要在配置里显式声明才有。
     * 不跟着团长走——一个只读成员在可写的团长运行里会变成可写，而没有任何东西会报错。
     */
    deploymentMode: member.writable === true ? 'workspace-write' : 'read-only',
    /*
     * **另外两档也得清掉**，与 `childAgentConfig` 一字不差的理由（那里写了长的）：
     * `resolveSandboxPolicy` 的优先级是 `approvedMode` > `sessionMode` >
     * `deploymentMode`，而 `...base` 把前两档原样带过来——只覆盖最低那一档时，
     * 上面那一行只改了个**没人读**的字段。
     */
    approvedMode: undefined,
    sessionMode: undefined,
    /*
     * **白名单只交名字，工具表不预置**，与子代理那条路（`childAgentConfig`）同构、
     * 理由一字不差（那边写了长的）：预置一刀会重复注册、会静默丢掉白名单够不着的
     * `blob_read`、还会把团长那次运行的身份烘焙进成员的工具——**黑板署名**是最直接的
     * 那一处（`tools.ts` 的 `by = actor.member ?? actor.team`），端团长那一把的话，
     * 成员写的每一条都署成团队名。裁剪由 `createAgent` 在出口做一次。
     *
     * 此前这里既不设 `tools` 也不设 `expert`，于是 `expertScoped` 直接原样返回
     * ——实测：`{ expert: 'reviewer' }`、`writable` 缺省为假的成员拿到全套 17 个工具，
     * 含 `Write` / `Edit` / `Bash` / `artifact_publish`。**`expert` 这一位因此是要害**：
     * 少了它就等于"全都给"。
     *
     * **两道闸方向不同、都要有**：身份闸门（`agent.ts` 的 `memberOf`、
     * `tools.ts` 的 `teamAdminTools`）挡的是"成员不该有的权力"，白名单挡的是
     * "这个专家不该有的能力"。合成一条的话，第一个既只读又需要 `Bash` 的专家就无处安放。
     */
    expert: { toolNames: allowed },
    /*
     * 宿主在团长装配时已经把提示词标志算进 `promptContext`，`...base` 会把那份结果原样
     * 带下来。只换 `extensions` 不够：成员仍会按团长标志渲染 `68-team.md`。在身份换成
     * member 的同一位置覆盖本包的标志，并把**工具表里没有的那两块**的节关掉：
     *
     *  - 子代理：`subagent_*` 在上面被剔掉了，而 `plugin.topos_plugin_subagent` 是插件在场
     *    即真的合成标志——不覆盖，`66-subagent.md` 会照常教成员去派一件它没有的工具。
     *  - 工作项：`50-work.md` / `51-approval.md` 点到的是整套 `work_*`，白名单只给了其中
     *    几件时节里仍会教成员调它没有的那几件，所以只有白名单覆盖整套时才渲染
     *    （`69-team-member.md` 也明说成员不管工作项）。
     *
     * 这两枚标志在派生配置里直接改是合法的：`agent-contributions.ts` 那道「只能给自己声明
     * 的标志赋值」校验只拦运行贡献的 `materialize`，派生运行不经过它。
     */
    promptContext: {
      ...base.promptContext,
      flags: {
        ...base.promptContext?.flags,
        ...teamPromptFlags({ extensions }),
        [SUBAGENT_PROMPT_FLAG]: false,
        // 成员不派子代理，派发前确认那一节也随之关掉。
        [SUBAGENT_ASK_PROMPT_FLAG]: false,
        [WORK_CATALOG_PROMPT_FLAG]:
          base.promptContext?.flags?.[WORK_CATALOG_PROMPT_FLAG] === true &&
          WORK_TOOL_NAMES.every((name) => allowed.includes(name)),
      },
    },
    /*
     * **运行时可写根一律清掉。**
     *
     * 它的来源是宿主给主 agent 开的那个口子（`run-driver.ts` 的
     * `[themesRoot(host.process.home)]`，为"模型写得进新主题"而开），与团队无关；
     * 而 `guardRuntimeWritePath` 的签名里**没有 policy**，全程不看模式——于是
     * `...base` 原样带下去的结果是：一个只读成员的 `runtimeWritableRoots` 与团长
     * 一字不差。正确形状是**只属于"用户直接在对话的那个 agent"，派生出去的运行
     * 一律不继承**（子代理那边是同一个洞，`childAgentConfig` 一并堵了）。
     */
    runtimeWritableRoots: undefined,
    /*
     * **额外可写根整个换掉，不继承团长那一份。**
     *
     * 与上面 `runtimeWritableRoots` 同源的一条：`...base` 会把团长的那一份原样带下来，
     * 而它是为**用户直接在对话的那个 agent** 开的，与成员无关。成员拿到的只能是这次
     * 显式交给它的对应权限档位（见 `extraWritableRootsByMode`）。
     *
     * 没给就是 `undefined`，原样透传调用方那一格——本函数不替它把"没给"翻译成空表。
     *
     * （此处曾写着"`resolveSandboxPolicy` 对空表与不声明的处置不同"，那是假的：
     * `policy.ts` 对入参 `undefined` 与 `[]` 产出的策略对象逐字节相同，那句"空表与不声明
     * 不是一回事"说的是它的**输出**。这一格该是 `undefined`，理由是它就是调用方给的
     * 那个值，不是下游分得开。）
     */
    extraWritableRoots:
      member.writable === true
        ? options.extraWritableRootsByMode?.workspaceWrite
        : options.extraWritableRootsByMode?.readOnly,
    workspaceConstrainedWritableRoots: options.extraWritableRootsByMode?.readOnly,
    workspaceConstrainedRootIdentity: options.extraWritableRootsByMode?.workspaceRootIdentity,
    // 团长那份按档位的清单同样不继承：与上面三格同时在场时 core 构造期抛。
    extraWritableRootsByMode: undefined,
    /*
     * **身份换成这个成员，并且把子代理面整个撤掉**。两件事都在这一处，理由不同：
     *
     *  - 身份：团长那一份权限绝不能漏给它。团长可在任意层级建项并指派给任意人，
     *    而成员只能在自己节点下建子项、且只能指派给自己（`authority.ts`）。
     *    `teamAdmin` 那道闸也吃这一行——`actor.role === 'member'` 时管理面不装。
     *  - 子代理：**成员不许派子代理**。裁决原话——它「是按成员数展开的扇出，正是编排权
     *    要防的东西」。它此前由 core 的 `memberOf(config)` 挡着，而那个判据读的正是
     *    `config.team.actor.role`；两块各自外置之后，core 不再认识"团队"这个词，
     *    这条禁令只能由**规矩的主人**兑现——也就是这里。做法是把子代理那个配置键
     *    **整个删掉**，于是那块能力在这次装配里**表达不出来**，而不是"装了但提示词里
     *    说了别用"。本包为此依赖 `@topos/plugin-subagent`（依赖是单向的：
     *    子代理不认识团队），比让两个组合根各记得传一次要牢靠得多。
     */
    extensions,
  };
}

/**
 * 成员那份 `extensions`：换掉团队身份、删掉子代理。
 *
 * 抽出来是为了它能被单独断言：「只读成员在可写团长运行里仍然只读」那类性质要能真的
 * 测到，而不是靠"我传了什么"间接推断。
 */
function memberExtensions(
  base: AgentConfig,
  member: string,
): Readonly<Record<string, unknown>> | undefined {
  const extensions = base.extensions;
  if (extensions === undefined) {
    return undefined;
  }
  const rest = Object.fromEntries(
    Object.entries(extensions).filter(([key]) => key !== SUBAGENT_CONFIG_KEY),
  );
  const team = teamConfigOf(base);
  if (team === undefined) {
    return rest;
  }
  const scoped: TeamRuntimeConfig = {
    ...team,
    actor: { team: team.config.name, role: 'member', member },
  };
  return { ...rest, [TEAM_CONFIG_KEY]: scoped };
}

function memberOf(config: AgentConfig, name: string): TeamMember {
  const team = teamConfigOf(config)?.config;
  const found = team?.members.find((one) => one.name === name);
  if (found === undefined) {
    /*
     * **抛，不静默跳过。** 名单里没有这个人却照样起一次运行，跑出来的东西没有身份、
     * 不受编排权约束，而工作项上写着它是某个成员干的——那是一条查不出来的假账。
     */
    throw new Error(
      `团队 ${team?.name ?? '(未装配)'} 里没有名叫 ${name} 的成员；` +
        `已登记的是：${(team?.members ?? []).map((one) => one.name).join(' / ') || '（一个都没有）'}`,
    );
  }
  return found;
}

/**
 * 兜底的那句收场原因，**说人话，但不丢原始终态**。
 *
 * 此前写的是「成员以 ${result.status} 收场」：「收场」与术语表里的「挂了 / 崩了」
 * 同一语域，而 `result.status` 是一个裸的英文枚举（`max_turns` / `truncated` …）。
 * 这两样从前只进模型的上下文，成员失败原因上屏之后（`TeamBoard.tsx`）它们成了
 * 用户读到的字。
 *
 * 终态说成中文，原始枚举进括号：**两边都得站得住**——模型要靠那个枚举分辨是轮数
 * 用尽还是输出截断，用户要靠前半句知道发生了什么。
 */
function terminalTextOf(status: MemberTerminalStatus, result: { readonly status: string }): string {
  const said = status === 'interrupted' ? '成员已被中断' : '成员未能完成这条工作项';
  return `${said}（运行终态：${result.status}）`;
}

/** 把一次收场翻成线上的终态。**被中断与失败必须分开**（与作业、子代理同规矩）。 */
function statusOf(ok: boolean, aborted: boolean): MemberTerminalStatus {
  if (aborted) {
    return 'interrupted';
  }
  return ok ? 'completed' : 'failed';
}

/**
 * **谁掐的**，从中止信号上取（与 `loop/run.ts` 的 `interruptedByOf` 同一条纪律）。
 *
 * 能掐一个成员的至少有三样——用户按停、会话归档、墙钟上限到点——**三者在信号上
 * 完全同形**。不取这一句，一次超时在工作项上写的是「成员以 interrupted 收场」，
 * 与被用户按停一字不差，而这两件事的下一步完全不同。
 *
 * **不是字符串就当没给**：`abort()` 的默认 `reason` 是一个 `DOMException`，
 * 把它 `String()` 出来的「AbortError: This operation was aborted」看着像解释，
 * 实际什么都没说。
 */
function abortReasonOf(signal: AbortSignal): string | undefined {
  const reason: unknown = signal.reason;
  return signal.aborted && typeof reason === 'string' && reason.trim() !== '' ? reason : undefined;
}

/** 外部执行入口抛错时，先按中止信号裁决终态，再决定是否暴露异常。 */
function caughtOutcomeOf(
  error: unknown,
  signal: AbortSignal,
): { readonly status: MemberTerminalStatus; readonly reason: string } {
  if (signal.aborted) {
    return {
      status: 'interrupted',
      reason: memberFailureReason(abortReasonOf(signal) ?? '这一位在交回结论前被停止'),
    };
  }
  return {
    status: 'failed',
    reason: memberFailureReason(error instanceof Error ? error.message : String(error)),
  };
}

function beginMemberExecution(input: {
  readonly parent: RunContext;
  readonly session: ReturnType<typeof openSessionContext>;
  readonly config: AgentConfig;
  readonly item: WorkItem;
  readonly name: string;
  readonly member: TeamMember;
  readonly execution: MemberExecutionRuntime;
  readonly project?: string | undefined;
  readonly members: MemberRegistry;
  readonly emit: AgentEventSink;
}): {
  readonly ticket: ReturnType<MemberRegistry['begin']>;
  readonly run: RunContext;
  readonly agent: ReturnType<typeof createAgent>;
} {
  const ticket = input.members.begin({ workId: input.item.id, member: input.name }, input.item);
  let run!: RunContext;
  try {
    run = beginRun(input.session, {
      runId: `${input.parent.runId}-member-${input.item.id}`,
      signal: ticket.signal,
    });
    const agent = createAgent(run, input.config);
    input.emit(
      memberFrameOf(
        memberStartedEvent({
          member: input.name,
          workItemId: input.item.id,
          expert: input.member.expert,
          task: taskOf(input.item),
          execution: input.execution,
          ...(input.project === undefined ? {} : { project: input.project }),
        }),
      ),
    );
    return { ticket, run, agent };
  } catch (error) {
    run?.dispose();
    input.session.dispose();
    ticket.settle({
      status: 'failed',
      reason: memberFailureReason(error instanceof Error ? error.message : String(error)),
    });
    throw error;
  }
}

/**
 * 造一个「起一个成员」的启动函数。
 *
 * `base` 是**团长这一轮的配置**：模型、端点、边界、审批通道都从它继承，
 * 成员条目与它的专家只覆盖上面那几件（`memberAgentConfig`）。
 */
export function createMemberStarter(
  parent: RunContext,
  base: AgentConfig,
  starterOptions: MemberStarterOptions,
): MemberStarter {
  return async (item, options) => {
    const name = memberParamsOf(item.assignee) ?? '';
    // **先解析成员，再发 `member.started`**：名字对不上时它从来没跑起来过，
    // 先起后败会在界面上闪出一个根本不存在的成员（子代理那边同一条裁决）。
    const member = memberOf(base, name);
    assertActive(parent, `为成员 ${name} 起子会话`);
    const { delegate, expert } = await entryOf(base, member, starterOptions);

    const sessionId = memberSessionIdOf(parent.session.sessionId, name, item.id);
    /*
     * **中止信号来自会话级名册，不是父运行。**
     *
     * 接父运行那个信号的后果实测过：团长一 `dispose`（`run-driver.ts` 的 finally
     * 每一轮都做），在飞的成员当场变成 `interrupted`、工作项落 `cancelled`，
     * 而用户看到的是「team 实际运行不起来」。成员执行的是一条**会话作用域**的
     * 工作项，生命周期只能被它自己那一层或更上层终结（骨架「引用只许向上」）。
     */
    /*
     * **只把那一格交下去，不交整份 `starterOptions`。**
     *
     * 整份也能通过类型（`Pick` 的形状是它的子集），但那样一来「旧形状要复活得先改签名」
     * 就只剩半句真：`inheritedTools` 已经顺着实参流进函数里了，只是类型上看不见，
     * 把它加回 `Pick` 的联合只需要改一个词、零个调用点。显式取一格之后，那批工具对象
     * **根本没进过这个函数**，要拿到它得先改这里——那才是真的藏不住。
     */
    const config = memberAgentConfig(base, member, expert, {
      extraWritableRootsByMode: starterOptions.extraWritableRootsByMode,
    });
    const execution = await executionFor(delegate, member, starterOptions.execution);
    const instructions = await starterOptions.instructions?.(member);
    /*
     * **外部成员与内部成员收到的东西不一样**，理由不是偏好，是它们手上有什么：
     * 内部成员端着黑板两件套，按需去拉是既有裁决（黑板是纯拉取的）；
     * 外部进程手上**一件本仓的工具都没有**。
     */
    const task =
      delegate === undefined ? startTextOf(item) : await externalTextOf(parent, base, item);
    const memberInput = instructions === undefined ? task : `${instructions}\n\n${task}`;
    const session = openSessionContext(parent.session.workspace, { sessionId });
    const { ticket, run, agent } = beginMemberExecution({
      parent,
      session,
      config,
      item,
      name,
      member,
      execution,
      ...(delegate?.project === undefined ? {} : { project: delegate.project }),
      members: starterOptions.members,
      emit: options.emit,
    });

    const done = (async (): Promise<MemberOutcome> => {
      let status: MemberTerminalStatus = 'failed';
      let summary = '';
      let reason: string | undefined;
      try {
        // **模型收到的是 `startTextOf`，上屏的是 `taskOf`**：那句去黑板哪个主题取前置
        // 结论的机器指令只走这一条路，不进 `member.started`（见 `taskOf` 的说明）。
        if (delegate === undefined) {
          const result = await agent.start({
            input: [{ type: 'user.message', text: memberInput }],
          });
          summary = await lastAssistantText(run);
          // **判的是成员自己那条信号**：父运行的信号从这一轮起与它无关了。
          status = statusOf(result.status === 'ok', ticket.signal.aborted);
          if (status !== 'completed') {
            reason = memberFailureReason(
              abortReasonOf(ticket.signal) ??
                result.error?.message ??
                terminalTextOf(status, result),
              summary,
            );
          }
        } else {
          // 外部 Agent 看到的完整输入先落日志，再跨进程或网络发出。
          await run.session.log.append([{ type: 'user.message', text: memberInput }]);
          summary = await delegate({
            task: memberInput,
            signal: ticket.signal,
            member,
            workItemId: item.id,
            /*
             * **进度只发给界面**：它不进黑板、不进团长的上下文，也不参与调度。
             * 与那三帧走同一个 `emit` 出口是对的——它们说的是同一位成员的同一件事，
             * 分两个出口只会让界面去关心"这两条流谁先到"。
             */
            onProgress: (note) => {
              options.emit(
                memberFrameOf(memberProgressEvent({ member: name, workItemId: item.id, note })),
              );
            },
            // 过程条目走同一个出口：成员卡那一层把它并进卡、不把原始帧往下传。
            onActivity: (entry) => {
              options.emit(memberActivityFrameOf({ member: name, workItemId: item.id, entry }));
            },
          });
          status = statusOf(true, ticket.signal.aborted);
          if (status !== 'completed') {
            reason = memberFailureReason(
              abortReasonOf(ticket.signal) ?? '这一位在交回结论前被停止',
              summary,
            );
          }
        }
      } catch (error) {
        /*
         * 成员炸了**不许把团长也带走**：隔离风险正是它有自己会话的全部意义。
         *
         * 原文照留，但后面补一句下一步——这句话现在同时进模型的上下文与团队看板
         * （`TeamBoard.tsx`），而一条只说"异常"的消息在屏幕上等于没说。
         */
        ({ status, reason } = caughtOutcomeOf(error, ticket.signal));
      } finally {
        /*
         * **上黑板之前先问一次「这一项现在还归我吗」**（见 `stillOwnedBy`）。
         *
         * 问的时机只能在这里：判据是**此刻**树上的指派，而改派可以发生在这次运行的
         * 任何一刻。提前到起跑那会儿问，问的是一个已经过期的答案。
         */
        if (await stillOwnedBy(parent, base, item)) {
          await postToBoard(parent, config, {
            member: name,
            workId: item.id,
            summary,
            reason,
          });
        }
        const settled = { member: name, workItemId: item.id, status };
        options.emit(memberFrameOf(memberStatusEvent({ ...settled, reason })));
        // 两帧分开：前者答"怎么收的尾"，后者答"得出了什么"。中途接入的消费者
        // 可能只拿得到后者。
        options.emit(memberFrameOf(memberReportEvent({ ...settled, summary })));
        run.dispose();
        session.dispose();
        /*
         * **从名册上划掉排在最后一步，且必须排在上黑板之后。**
         *
         * 划掉这一下会把团长叫醒，而它醒来第一件事就是按 `topic` 去黑板取结论——
         * 早唤醒一步，取到的是一块还没写上去的空黑板。子代理那边为同一件事踩过一次
         * （`subagent/registry.ts` 的 `settleEntry`：「早唤醒一步，排空的就是一个空盒子」）。
         */
        ticket.settle({ status, ...(reason === undefined ? {} : { reason }) });
      }
      return { sessionId, status, summary, ...(reason === undefined ? {} : { reason }) };
    })();

    return { done, tools: agent.tools, config };
  };
}

/**
 * **团长交代的那段话，一个字不多**。标题是"做什么"，细节是"做到什么份上"。
 *
 * 这一份是 `member.started` 那一帧的 `task`，而那一帧会被**原样画到团队看板上给用户看**
 * （`TeamBoard.tsx` 的 `MarkdownBody`）。所以它只许装人话——工具名、`topic=` 这类内部键
 * 一个都不许进（`rules/user-facing-copy.md` 禁令一）。要给模型的机器指令走
 * {@link startTextOf}。
 */
function taskOf(item: WorkItem): string {
  return item.detail === undefined ? item.title : `${item.title}\n\n${item.detail}`;
}

/**
 * 每条成员输入自带的来源凭据。系统提示词（`69-team-member.md`）负责长期角色边界，
 * 这一句只证明**眼前这条**已经走过工作项派发——角色边界那几句不在这里重复一遍。
 */
export const MEMBER_DISPATCH_NOTE =
  '[系统] 这是团长经工作项正式派发给你的任务；完成后在最终回复中交回结论。';

/**
 * 「前置的结论在黑板上哪个主题」这句话。**纯机器指令，只进模型请求。**
 *
 * 黑板是纯拉取的：没有这一句，成员根本不知道前置的结论写在哪儿——它除团章与团长那段
 * 任务说明之外查不到任何东西（工作项视图按会话流裁，成员跑在自己的会话上，那棵树它
 * 一眼都看不见）。（被拒的是"点对点的内容管道"，不是"唤醒"——这一句的成本是零。）
 *
 * **不说「前置已完成」**：进入进行中那一关允许豁免（`plugin-work` 的 `entryProblem`），
 * 于是一条被豁免的前置可能压根没在黑板上留下东西。教它"取不到就是没留下结论"，
 * 比给它一句在豁免场景下会撒谎的话有用。
 *
 * 生成放在这里而不是放在自动派发那一侧写进 `detail`：正文有两个读者（模型与用户），
 * 而这段话只该给其中一个；顺带，团长**手动**推进一条有前置的项时从前一个字都没有，
 * 挪到起跑这一刻之后两条路一视同仁。
 */
export function dependencyBriefing(deps: readonly WorkId[]): string | undefined {
  if (deps.length === 0) {
    return undefined;
  }
  const topics = deps.map((id) => `topic=${id}`).join('、');
  return (
    `这一项声明的前置工作项是 ${deps.join('、')}。前置的结论以工作项标识为主题写在黑板上——` +
    `着手之前先用 blackboard_read 按 ${topics} 取回来；取不到就是那一项没有留下结论。`
  );
}

/**
 * **成员这次运行真正收到的输入**：团长那段话，外加那句去哪儿取前置结论的机器指令。
 *
 * 与 {@link taskOf} 分成两个函数就是那道分界线本身：**上屏的那一份没有第二段**。
 * 拼成一条 `user.message` 而不是发两条，是因为连着两条同角色消息在部分兼容端点上会被
 * 拒——那与本次要修的事无关，不必为它冒险。
 */
function startTextOf(item: WorkItem): string {
  const briefing = dependencyBriefing(item.dependsOn ?? []);
  return [MEMBER_DISPATCH_NOTE, taskOf(item), briefing].filter(Boolean).join('\n\n');
}

/**
 * **交给外部命令行成员的那段话。**
 *
 * ## 它与内部成员那一份差在哪儿
 *
 * 差的不是措辞，是**对方手上有什么**。内部成员端着黑板两件套，因此给它一句"去哪个主题
 * 取前置结论"就够了（`dependencyBriefing`，黑板是纯拉取的）。外部进程手上一件本仓的
 * 工具都没有——那句话对它是一条**执行不了的指令**，而前置结论一个字都到不了它手上。
 *
 * 实测的现象：一位跑本机 CLI 的成员在结论里写「当前会话没有黑板写入工具，因此未能写入
 * topic=…」。它说得对，而它花在找那个工具上的时间是白花的。
 *
 * ## 因此这一份做两件事
 *
 *  1. **前置结论直接内联**。多付一次读的代价是真的，但对面没有第二条路取它。
 *  2. **明说"最终回复就是结论"**。它交回来的那段文本会由 `postToBoard` 以它的名字
 *     记上黑板——对面不需要、也没法自己动手。不说这一句，它会去找一个不存在的东西。
 *
 * 读黑板失败一律咽掉：拿不到前置结论时它仍然可以按任务正文开工，而把一次读盘抖动
 * 变成"这一项起不来"是更坏的收场。
 */
async function externalTextOf(
  parent: RunContext,
  base: AgentConfig,
  item: WorkItem,
): Promise<string> {
  const deps = item.dependsOn ?? [];
  const team = teamConfigOf(base);
  const posts =
    deps.length === 0 || team === undefined
      ? []
      : await Promise.all(
          deps.map(async (topic) =>
            blackboardFor(parent, team)
              .read({ topic })
              .catch(() => []),
          ),
        ).then((groups) => groups.flat());
  const prior =
    posts.length === 0
      ? []
      : [
          '## 前置结论',
          ...posts.map((post) => `### ${post.by}（${post.topic}）\n\n${post.content}`),
        ];
  return [
    MEMBER_DISPATCH_NOTE,
    taskOf(item),
    ...prior,
    '## 怎么把结论交回来',
    EXTERNAL_HANDBACK_NOTE,
  ].join('\n\n');
}

/**
 * 交给外部成员的那句「怎么交回结论」。
 *
 * **导出是给用例用的**：断言这段话在不在只能拿这个常量比，抄一句字面量进 `toContain`
 * 会在措辞改一个字之后变成一片红，更糟的是——它抄的那半句可能在别处也出现，
 * 于是这条断言在这段话整个消失时照样绿（实测的变异检验正是这么漏掉一次的）。
 * 与 {@link SUPERSEDED_NOTE} 同一条理由。
 */
export const EXTERNAL_HANDBACK_NOTE =
  '**你的最终回复就是交回的结论**，它会以你的名字记录下来，不需要调用任何工具提交。' +
  '份量大的产出写成文件，回复里写明路径。';

/**
 * 收尾这一刻，**这一项还归不归这位成员**。
 *
 * ## 为什么这里要再问一遍
 *
 * 编排权那道闸（`authority.ts`）只接在**工具面**（`runtime.ts` 的 `WorkOperationGate`，
 * 由 `plugin-work` 的 `tools.ts` 调）。团长在成员还在飞的时候把这一项改派给别人，
 * 是一次**合法**的 `work_update`——而没有任何一处会去 abort 那位旧成员。于是它跑完
 * 之后照旧把结论写在一条已经归别人的项上。`postToBoard` 与成员执行器的终态写回
 * 都必须在 Team 自己的边界上重问一次归属。
 *
 * ## 判据是完整尝试身份
 *
 * 只比负责人挡不住 A→B→A；只比代次挡不住运行时重建后的同代次。因此必须用启动时的
 * `{ id, lifecycleId, attempt, assignee }` 与权威项整体比较。存储缺失或读取失败时保守地禁止发布：
 * 无法证明尚属于当前尝试的结论，不能污染共享上下文。
 */
async function stillOwnedBy(
  parent: RunContext,
  base: AgentConfig,
  attempt: WorkItem,
): Promise<boolean> {
  const store = workStoreFor(parent, base);
  if (store === undefined) {
    return false;
  }
  try {
    const current = (await store.load()).find((item) => item.id === attempt.id);
    return current !== undefined && sameTeamWorkAttempt(current, attempt);
  } catch {
    return false;
  }
}

/**
 * 结论上黑板。**失败也要写**——一片空白的黑板与"它还没说话"在团长那边不可分辨，
 * 而这两件事的下一步完全不同。
 *
 * 写失败一律咽掉：这条回调跑在一次收尾的路径上，把它抛出去只会让一次本来收好的
 * 运行变成一次异常收尾，而结局本身已经经事件报出去了。
 */
async function postToBoard(
  parent: RunContext,
  config: AgentConfig,
  input: {
    member: string;
    workId: string;
    summary: string;
    reason?: string | undefined;
  },
): Promise<void> {
  const team = teamConfigOf(config);
  if (team === undefined) {
    return;
  }
  const blackboard = blackboardFor(parent, team);
  const content = memberBoardBody(input.summary, input.reason);
  await blackboard.write({ by: input.member, topic: input.workId, content }).catch(() => undefined);
}

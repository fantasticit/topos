import type { UiSession } from './app-state.js';
import {
  applyQueueEnvelope,
  queueEnvelopeOf,
  type QueuedItem,
  type QueueSnapshots,
} from './session-queue.js';
import {
  pendingRequestsOf,
  withoutRequest,
  type PendingRequest,
  type RequestOutcomeEntry,
  type RequestOutcomeStatus,
} from './pending-request.js';
import {
  applyFrameWith,
  emptyTranscript,
  frameRunIdOf,
  seenKeyOf,
  type TranscriptState,
} from './transcript-model.js';
import { emptyWorkTrees, foldWorkFrame, type WorkTrees } from './work-tree.js';
import { appendRun, emptyLedger, type RunLedger } from './run-ledger.js';
import { publishedLibraryRowOf, withPublishedArtifact } from './library-live.js';
import { decodeServerFrame, parseServerFrame, type ServerFrame } from '@topos/core/protocol';

// 取数据形状，不取组件——理由见 `team-board-data.ts`：这条边把整条组件链拖进了状态层。
import { emptyBoard, type TeamBoardData } from './team-board-data.js';
import type { KernelPluginListing } from './kernel-plugin-commands.js';
import { NO_PLUGIN_COMMANDS, type PluginCommandListing } from './plugin-slash-commands.js';
import { emptyAutomation, type AutomationSnapshot } from './automation-view.js';

export type SessionPhase = UiSession['phase'];

export type AgentEnvelope =
  /**
   * **这条会话此刻排着哪些还没执行的话**，全量快照（形状与理由见 `session-queue.ts`）。
   *
   * 与 `frame` 同一条投递作用域：宿主只发给 `attach` 过这条会话的连接——里面装的是
   * 用户原文。空表与缺席的区别同下面那条 `pending`。
   */
  | {
      readonly type: 'queue';
      readonly sessionId: string;
      readonly items: readonly QueuedItem[];
    }
  | {
      readonly type: 'status';
      readonly sessionId: string;
      readonly phase: SessionPhase;
      readonly reason?: string;
      /**
       * 后台服务说：此刻**真正还停着**的就这些。`attach` 收尾那一条带它。
       *
       * 界面此前是猜的——"我收到过这条 `request` 帧"就当它还等着人答。而后台服务
       * 是常驻的、内存帧表从不清空，重开界面时 `attach` 会把当初那次审批的帧原样
       * 补一遍：**一条早就点过同意的审批于是又摆到人面前**。停着的槽在
       * `RequestHub` 手里，兑现了就删，所以这一份是事实。
       *
       * **缺席不等于空表**：缺席是"这个后台服务说不出来"（老版本），那时维持原样；
       * 空表是"我确认一个都没有"，那时清干净。
       */
      readonly pending?: readonly PendingRequest[];
    }
  /**
   * **后台服务那边多了一条会话。**
   *
   * 会话不只由用户在这个界面上新建：定时任务到点触发时是后台服务自己开一条。
   * 少了这一档，那条任务在列表里根本不出现——`status` 那一条只更新**界面已经知道的**
   * 会话，认不出的一律丢掉，而这条新会话正是认不出的那种。用户看到的是「定时任务
   * 触发了，任务列表里什么都没有，重启客户端才出现」。
   */
  | {
      readonly type: 'session';
      readonly session: {
        readonly sessionId: string;
        readonly workspaceId: string;
        readonly phase: SessionPhase;
        readonly createdAt?: number;
      };
    }
  | {
      readonly type: 'frame';
      readonly sessionId: string;
      readonly frame: unknown;
      /**
       * 宿主说这一帧是**历史回放**。界面据此决定要不要把 `request` 帧当成
       * "还等着人作答"——它自己判不出来：一条刚建好的会话与一条早就结束的会话
       * 相位都是 `idle`。
       */
      readonly replay?: boolean;
    }
  /**
   * **客户端自己的东西被宿主改了**，去重读一遍。
   *
   * 唯一一条不带 `sessionId` 的信封：外观是整个客户端的状态，不属于任何一条会话。
   * 它今天只有一个来源——模型调了 `theme_apply` 并且用户点了头。收不到它的后果
   * 不是报错，是"模型说换好了、屏幕纹丝不动，重启才看得见"。
   */
  | { readonly type: 'desktop'; readonly change: 'appearance' };

export interface ListedWorkspace {
  readonly id: string;
  readonly name: string;
}

export interface ListedModel {
  readonly id: string;
  readonly displayName: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKeySet: boolean;
  /**
   * `fillUsage` 与 `usageScope` 界面**不编辑，只负责原样带回去**。
   *
   * `upsertModelProfile` 是整条替换：界面不带它们，一次"改个密钥"就把用户手配的
   * 补零字段、用量口径**全部清空**，而屏幕上没有任何区别。
   *
   * `contextWindow` 与 `rpmLimit` 是表单里真正的两格（见 `ModelCenter.tsx`）：
   * 前者喂上下文预算，后者喂 RPM 闸。它们要读得回来，否则编辑时那两格永远是空白，
   * 而一次保存就把配好的数清掉。
   */
  readonly fillUsage?: readonly string[] | undefined;
  readonly contextWindow?: number | undefined;
  readonly rpmLimit?: number | undefined;
  readonly usageScope?: string | undefined;
}

export interface LibraryRow {
  readonly id: string;
  /**
   * 这件产物来自哪个工作空间。**只有跨空间那一档才有**——单空间那一档里所有行都
   * 来自同一个地方，带上它是噪声。
   */
  readonly workspaceId?: string | undefined;
  readonly name: string;
  readonly kind: string;
  readonly status: string;
  readonly bytes: number;
  readonly createdAt: number;
  readonly mediaType: string;
  readonly sessionId: string;
  /** 产生这件产物的运行。历史回放据此把文件放回对应的助手轮次。 */
  readonly runId?: string | undefined;
  /**
   * 内容摘要。**用来折叠同一份字节的重复行**（`library-dedupe.ts`）——那两条的
   * 名字恰恰不同，按名字什么都抓不到。老宿主不回传它，因此是可缺省的。
   */
  readonly digest?: string | undefined;
  /**
   * 交付目录里那个文件还在不在。**三态，`undefined` 是其中一态**：老宿主不回这个
   * 字段，捞回来的残骸也说不出落点——那时什么都别说，别把"答不上来"显示成"没了"。
   *
   * 它与 `status` 是两件不同的事，别合并：`status` 说的是**资料库里那份内容**还在不在
   * （墓碑 = 已清理），这一位说的是**用户手上那个文件**还在不在。删掉 `out/` 只动后者，
   * 而那正是实测报的 bug——页面此前对此一个字都不说。
   */
  readonly delivered?: boolean | undefined;
}

/**
 * 清单里的一条技能 / 专家：名字 + 一句话适用时机。
 *
 * **描述可能没有**——工作区里躺着用户手写的、没有 frontmatter 的技能，抠不出描述
 * 不等于它不存在。缺了描述照常显示这一条，只是少一行字。
 */
export interface ListedAsset {
  readonly name: string;
  readonly description?: string | undefined;
  readonly origin?: 'user' | 'workspace' | undefined;
  readonly removable?: true | undefined;
  /**
   * 给人看的称呼（内置专家那批是**人名**，如「寇豆码」）与职业。
   *
   * **两栏都是后台报上来的**（`expert.list` 走 `expertDisplayOf`），界面不自己造：
   * 它们写在专家卡自己的 JSON 里，而这一侧连那份文件都读不到。
   *
   * **技能没有这两栏**——它的正文里根本没有这两个字段，缺席是常态而不是异常。
   */
  readonly displayName?: string | undefined;
  readonly profession?: string | undefined;
}

/*
 * **这里曾经有 `PluginRow`**：沙箱插件（一次工具调用起一个进程、清单声明权限、
 * `plugins/enabled.json` 白名单）在界面上的那一行。整条机制已经退役——「只有一种
 * 插件：内核级、与 core 同进程同信任级」那条裁决之后，它描述的是一个不存在的差别。
 * 运行时装进来的那些现在走 `KernelPluginListing`（授信门禁那一条）。
 */

/**
 * 一个**能力块**（九个 `@topos/plugin-*`）。与运行时装进来的内核级插件
 * （`KernelPluginListing`）是两种东西，因此是两个类型：能力块编译期链接、缺省全开，
 * 「停用」的意思是**下次运行不装**且随时拨得回来。
 */
export interface CapabilityRow {
  readonly id: string;
  readonly packageName: string;
  /** 级联之后的结论：下一轮到底装不装。 */
  readonly enabled: boolean;
  /** 它自己那一档。与 `enabled` 不同时说明是被地基带着关的。 */
  readonly selfEnabled: boolean;
  /** 停不了的理由。有值即不给开关——那不是"暂时不支持"，是这个宿主的形态。 */
  readonly pinned?: string | undefined;
  /** 被哪个环境变量锁死。有值即界面改不动——那是部署方的决定。 */
  readonly lockedBy?: string | undefined;
  /** 被哪一块带着关了。 */
  readonly blockedBy?: string | undefined;
  /**
   * **开着，但还差一件配置**，因此工具仍然不在模型手里。有值即把这句话摆出来。
   *
   * 与上面三条的分工：那三条回答"这一格为什么拨不动 / 为什么是关的"，这一条回答
   * "拨到开了，为什么还是没生效"。**这句话就是那两个开关分得开的全部理由**：
   * 少了它，插件页上一行写着"已启用"的能力，模型手里却一件工具都没有。
   */
  readonly needsConfig?: string | undefined;
  /**
   * 这一块要用哪几个模型，以及**现在各指到哪个档案**。
   *
   * 有它即在卡片上摆一个下拉——「插件要用的模型，配置跟着插件走」的落点就是这里。
   * 从前这条指派在「设置 → 模型」那一屏上（每张档案卡两个图标），于是用户要在两个
   * 页面之间来回：能力的开关在这边，能力用哪个模型在那边。
   */
  readonly models?: readonly CapabilityModelBinding[] | undefined;
}

/** 一格模型槽：**要什么**（`label` / `hint`）+ **现在指到哪**（`profileId`）。 */
export interface CapabilityModelBinding {
  readonly key: string;
  readonly label: string;
  readonly hint?: string | undefined;
  /** 当前指派的档案 id。`null` = 还没指派。 */
  readonly profileId: string | null;
}

export interface LiveState {
  /**
   * 用户希望被怎么称呼（`desktop/config.json` 的 `displayName`）。**空串即还没问过**——
   * 引导页的第一步就看它。与 `ListedModel.displayName` 不是一回事，因此另起一个名字。
   */
  readonly userName: string;
  /**
   * 用户**明说过不用称呼他**（`desktop/config.json` 的 `nameSkipped`）。
   *
   * 与"还没问过"（`userName === ''`）不是一回事，两者混同的形态是：点了「跳过」，
   * 下次开机又是一整屏引导，唯一出口还是「跳过」——永远如此。
   */
  readonly nameSkipped: boolean;
  /**
   * **首轮拉取走完了没有。**
   *
   * `connected` 只说通道通了，不说数据到了：`bootstrapHost` 先发连接、随后才逐个去问
   * 工作区、模型、桌面设置。那几百毫秒里三样都是空，而"还没问过"与"问过了确实是空"
   * 在状态里长得一模一样——引导页于是整整齐齐地闪一下（用户实测到的就是这个）。
   *
   * 因此另立一个字段，而不是拿"某样数据非空"去推：一台真的什么都没有的新机器，
   * 那种推法永远推不出"问完了"。
   */
  readonly bootstrapped: boolean;
  readonly sessions: readonly UiSession[];
  /**
   * 各会话排着的那些还没执行的话（`session-queue.ts`）。
   *
   * **单独一张表，不挂进 `UiSession`**：`hydrate` 会整条重建 `sessions`，而归档那条路
   * 之后不 attach——挂在会话上的队列会消失且补不回来。
   */
  readonly queues: QueueSnapshots;
  readonly transcripts: Readonly<Record<string, TranscriptState>>;
  /**
   * 每条会话那棵**工作项树的完整投影**（`work-tree.ts`）。与 `transcripts` 并列、
   * 同一个键空间，但答的不是同一个问题。
   *
   * **它与 `TranscriptState.rows` 不许互相顶替**：`rows` 是"这条会话见过的那部分"
   * （`transcript-work.ts` 的 `resetRows` 明写没见过的项不建行，那条纪律继续有效），
   * 这一份是"树上此刻有什么"。拿 `rows` 去算「n/m 完成」会分母缺项、画依赖图会出悬空
   * 边——而长运行与跨会话正是活动面板存在的全部理由（`design.md` D5）。
   *
   * **纯派生、只读**：它是帧的折叠，没有任何一处写回。
   */
  readonly workTrees: WorkTrees;
  /**
   * 这个客户端**见过哪几次运行、各自怎么收的场**（`run-ledger.ts`）。
   *
   * 与转录分开：转录记的是"屏幕上该出现什么"，台账记的是"哪一次运行、什么标识"。
   * 后者此前根本不存在——`runId` 一路带到了转录里，却只被拿去拼 React key，于是
   * 诊断页想 inspect 一次运行时，连它的标识都说不出来。
   */
  readonly runs: RunLedger;
  readonly workspaces: readonly ListedWorkspace[];
  readonly models: readonly ListedModel[];
  readonly currentModelId: string | null;
  readonly library: readonly LibraryRow[];
  readonly skills: readonly ListedAsset[];
  readonly experts: readonly ListedAsset[];
  /** 这个工作区里登记的团队名。 */
  readonly teams: readonly string[];
  /** 当前会话所属团队的黑板。**只追加**：它是"谁得出了什么结论"的账。 */
  readonly board: TeamBoardData;
  /*
   * **这里从前有 `visionId` 与 `imageGenId` 两格。** 它们是「哪一块能力用哪个模型」
   * 这条指派在主模型配置上的两个具名字段，现在住在能力块自己那一行里
   * （`CapabilityRow.models`）——配置跟着插件走。
   */
  /**
   * 工作区里的流程模板。**含解析不了的那些**——用户得看得见才改得动。
   *
   * 仍是名字数组：它走 `listNamedDirs` 而不是 `workflows.list()`，那个来源会
   * 整份校验并**过滤掉坏模板**，正好和"看得见才改得动"相反。
   */
  readonly workflows: readonly string[];
  /** 各个能力块这一轮的处境。见 `CapabilityRow`。 */
  readonly capabilities: readonly CapabilityRow[];
  /**
   * **内核级插件**：运行时从 `<home>/plugins/` 装进来的那些。与能力块分开的字段，
   * 因为它们的"开关"是两种动作：能力块是可来回拨的偏好，这一档是一次**不可逆**的
   * 授信（点头即 `import`，而 ESM 没有卸载，收回要重启客户端）。
   */
  readonly kernelPlugins: KernelPluginListing;
  /**
   * 这些插件贡献的**斜杠命令**：生效的那张表，加上每一条没生效的理由。
   *
   * 与 `kernelPlugins` 分开的字段，因为它们答的不是同一个问题：那一份是「盘上有
   * 哪些包、哪些我批过」（点头之前的那一屏，一行插件代码都不执行），这一份是
   * 「批过的那些给我带来了哪几条命令」（宿主为了答它必须真的把包装起来）。
   *
   * **被拒的那些也在这里**：不带的话，用户装了插件、命令没出现，而没有任何一处
   * 说得出为什么。
   */
  readonly pluginCommands: PluginCommandListing;
  /**
   * 「定时任务」那一屏读到的一整份：任务、运行记录、以及**后台服务在不在**。
   *
   * **住在这里而不是组件里**：挂在组件上的话，用户切走再切回来就得重新问一次宿主，
   * 而 `automation.list` 在任务文档被手工改坏时会抛错——那次重问会把一条与他此刻做的
   * 事毫无关系的失败摆回他面前。
   *
   * `service` 缺省是「说不上来」而不是「在跑」（`emptyAutomation`）：把不知道缺省成
   * 在跑，界面就会在还没问过宿主时画出一屏"任务会按时执行"。
   */
  readonly automation: AutomationSnapshot;
  /**
   * host 当前**真正打开**的那个工作区。
   *
   * 它与界面上的选中项分开：选中是意图，这个是事实。两者一样时界面是对的；
   * 不一样说明装载还在路上——而此前根本没有这个事实，于是"换了空间但内容没换"
   * 在状态里表达不出来，界面也就无从知道。
   */
  readonly openedWorkspaceId: string | null;
  readonly connected: boolean;
  /** 上一条失败的机器可读码（`SESSION_LOCKED` 一类）。没有就是空串。 */
  readonly lastErrorCode: string;
  /** 上一次失败属于哪条会话。空串表示与会话无关。见 `LiveAction` 的 `error`。 */
  readonly lastErrorSessionId: string;
  /**
   * 用户最后发出去的那句话。
   *
   * 「强制接管」之后要**把它重发**——不留着的话用户得自己再打一遍，而他刚打过。
   */
  readonly lastUserText: string;
  /** 上一次提交点名的模型档案。接管之后的重发要用同一个，见 `app-flows` 的注释。 */
  readonly lastUserModelProfileId: string;
  readonly lastError: string;
}

export type LiveAction =
  | { readonly type: 'connected'; readonly connected: boolean }
  | {
      readonly type: 'error';
      readonly message: string;
      readonly code?: string | undefined;
      /**
       * 这次失败**属于哪条会话**。不给即与会话无关（连不上宿主之类）。
       *
       * 少了它，一条会话的失败会跟着用户走到下一条会话上：那条占用提示仍挂着，
       * 而「强制接管」按钮绑的是**当前**会话——点下去会对一条从没被锁过的会话
       * 强抢锁，还把上一条会话的话灌进去。
       */
      readonly sessionId?: string | undefined;
    }
  | {
      readonly type: 'hydrate';
      readonly userName?: string | undefined;
      readonly nameSkipped?: boolean | undefined;
      /** 首轮拉取走完时置一次。**只置不清**——断线重连不该让引导页重新闪一遍。 */
      readonly bootstrapped?: true | undefined;
      readonly openedWorkspaceId?: string | undefined;
      readonly sessions?: readonly UiSession[];
      readonly workspaces?: readonly ListedWorkspace[];
      readonly models?: readonly ListedModel[];
      readonly currentModelId?: string | null;
      readonly library?: readonly LibraryRow[];
      readonly skills?: readonly ListedAsset[];
      readonly experts?: readonly ListedAsset[];
      readonly teams?: readonly string[];
      readonly board?: TeamBoardData;
      readonly workflows?: readonly string[];
      readonly capabilities?: readonly CapabilityRow[];
      readonly kernelPlugins?: KernelPluginListing;
      readonly pluginCommands?: PluginCommandListing;
      readonly automation?: AutomationSnapshot;
    }
  | { readonly type: 'envelope'; readonly envelope: AgentEnvelope }
  | { readonly type: 'put-session'; readonly session: UiSession }
  | {
      readonly type: 'answered';
      readonly sessionId: string;
      readonly requestId: string;
      readonly status?: RequestOutcomeStatus;
      /** 用户答出来的那句话。**带了才把落点写成对象**，否则维持裸状态串。 */
      readonly value?: string;
      /** 选的是哪一项。只有选择题有。 */
      readonly choiceId?: string;
      /** 多选时选中的全部项。 */
      readonly choiceIds?: readonly string[];
      /** MCP 服务的持续授权范围。 */
      readonly approvalScope?: 'workspace';
    }
  | {
      readonly type: 'local-user';
      readonly sessionId: string;
      readonly text: string;
      /**
       * 用户按下发送的那一刻（Unix 毫秒）。
       *
       * **由发起方给，不在 reducer 里读钟**：reducer 是纯函数（跨天那一档只有喂得进
       * 时刻才测得出），而且这个值必须是"提交那一瞬"而不是"这次 reduce 那一瞬"。
       *
       * 缺席就是缺席——界面那时不摆时刻，不拿此刻顶上。
       */
      readonly at?: number | undefined;
      /** 本次点名的模型档案。接管之后的重发要用同一个。 */
      readonly modelProfileId?: string | undefined;
    };

export function parseClientEnvelope(raw: unknown): AgentEnvelope | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const body = raw as Record<string, unknown>;
  if (
    body.type === 'status' &&
    typeof body.sessionId === 'string' &&
    typeof body.phase === 'string'
  ) {
    return {
      type: 'status',
      sessionId: body.sessionId,
      phase: body.phase as SessionPhase,
      ...(typeof body.reason === 'string' ? { reason: body.reason } : {}),
      /*
       * **未决名单要过这一关，且过关时就校验。**
       *
       * 这个函数是**逐字段白名单重建**的：不认识的字段一律不往下传。所以每加一个
       * 字段都得在这里补一笔——漏了的形态是宿主那半边挂上去、reducer 那半边读进来，
       * 两头各有各的用例，中间这一关把它整个丢掉，而**全仓一条用例都不会红**。
       *
       * 校验走 `pendingRequestsOf` 而不是原样赋值：这条改动的全部前提就是新老混搭，
       * 而这份名单随后要被 `withoutRequest` 与 `answerPayloadOf(request.type)` 拿去
       * 用——半截条目会当场抛在一个与它来路毫无关系的地方。
       *
       * **缺席与空表的区别在这里也必须保住**：字段不在就一个键都不写（老后台服务
       * 说不出，界面维持原样），字段在就给一份清过的表（哪怕是空的，那是"我确认一个
       * 都没有"）。
       */
      ...(body.pending === undefined ? {} : { pending: pendingRequestsOf(body.pending) }),
    };
  }
  if (body.type === 'frame' && typeof body.sessionId === 'string') {
    /*
     * **回放标记同样要过这一关。**
     *
     * 它此前不在白名单上，也就是说「回放的请求帧不进未决队列」那道闸**从落地起就
     * 没在生产里工作过**——`history-replay.ts` 每一帧都打了标记，而标记走到这里就没了。
     * 它自己那条用例是手搓信封直接喂 reducer 的，因此一直是绿的。
     */
    return {
      type: 'frame',
      sessionId: body.sessionId,
      frame: body.frame,
      ...(body.replay === true ? { replay: true } : {}),
    };
  }
  if (body.type === 'queue') {
    return queueEnvelopeOf(body);
  }
  if (body.type === 'session') {
    return sessionEnvelopeOf(body.session);
  }
  if (body.type === 'desktop' && body.change === 'appearance') {
    return { type: 'desktop', change: 'appearance' };
  }
  return undefined;
}

/**
 * 「多了一条会话」那一档，**逐字段重建**（与本函数其余各档同一条规矩）。
 *
 * 标识与工作区**两样都得有**：少任何一样，界面画出来的会是一行既点不开、也说不出
 * 属于哪个工作区的任务。**相位不是字符串时**退回 `idle`（与 `host-parse.ts:62` 同一
 * 写法，两处要一起改）——它随后由这条会话自己那条 `status` 说，而"这条会话存在"
 * 不该因为相位那一格有毛病就整条没了。
 *
 * 这里**不校验相位是不是认得的那五档**：宿主是唯一生产方，多一档的那天两边一起发版；
 * 而在这里挡一次，只会让一条真实存在的会话在界面上消失。
 */
function sessionEnvelopeOf(raw: unknown): AgentEnvelope | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const one = raw as Record<string, unknown>;
  if (typeof one.sessionId !== 'string' || typeof one.workspaceId !== 'string') {
    return undefined;
  }
  return {
    type: 'session',
    session: {
      sessionId: one.sessionId,
      workspaceId: one.workspaceId,
      phase: typeof one.phase === 'string' ? (one.phase as SessionPhase) : 'idle',
      // **不是数字就当没有**，不拿 0 顶上：0 会把这条任务钉死在时间轴的开头，
      // 于是一条刚触发的定时任务排到列表最下面（与 `host-parse.ts` 同一条）。
      ...(typeof one.createdAt === 'number' ? { createdAt: one.createdAt } : {}),
    },
  };
}

export function emptyLive(): LiveState {
  return {
    sessions: [],
    queues: {},
    transcripts: {},
    workTrees: emptyWorkTrees(),
    runs: emptyLedger(),
    workspaces: [],
    models: [],
    currentModelId: null,
    library: [],
    skills: [],
    experts: [],
    teams: [],
    board: emptyBoard(),
    workflows: [],
    kernelPlugins: { plugins: [], rejected: [] },
    pluginCommands: NO_PLUGIN_COMMANDS,
    automation: emptyAutomation(),
    capabilities: [],
    openedWorkspaceId: null,
    userName: '',
    nameSkipped: false,
    bootstrapped: false,
    connected: false,
    lastErrorCode: '',
    lastErrorSessionId: '',
    lastUserText: '',
    lastUserModelProfileId: '',
    lastError: '',
  };
}

/**
 * 只覆盖**这次带了值**的那些键。
 *
 * `undefined` 的语义是"这一问没问"，不是"把它清空"——一次只拉了会话列表的
 * `hydrate` 不该顺手把技能清单抹掉。
 *
 * 写成循环而不是十二个 `...(x === undefined ? {} : { x })`：每多一个字段就多一个
 * 三元、多一分圈复杂度，而它们表达的是同一件事。加到第十二个时 `reduceLive`
 * 撞上了复杂度上限。
 */
function patched(state: LiveState, action: Record<string, unknown>): LiveState {
  const next: Record<string, unknown> = { ...state };
  for (const [key, value] of Object.entries(action)) {
    // `type` 是动作的标签，不是状态的字段。
    if (key !== 'type' && value !== undefined) {
      next[key] = value;
    }
  }
  return next as unknown as LiveState;
}

export function reduceLive(state: LiveState, action: LiveAction): LiveState {
  if (action.type === 'connected') {
    return {
      ...state,
      connected: action.connected,
      lastError: action.connected ? '' : state.lastError,
      lastErrorCode: action.connected ? '' : state.lastErrorCode,
    };
  }
  if (action.type === 'error') {
    /*
     * 码要一路带到界面：它决定"该不该摆那个强制接管按钮"。靠匹配中文来判，
     * 文案改一次那个按钮就悄悄消失了——而它是用户撞上会话被占用时唯一的出路。
     */
    return {
      ...state,
      lastError: action.message,
      lastErrorCode: action.code ?? '',
      lastErrorSessionId: action.sessionId ?? '',
    };
  }
  if (action.type === 'hydrate') {
    const next = patched(state, action);
    if (action.sessions === undefined) {
      return next;
    }
    return { ...next, sessions: keepSessionTitles(state.sessions, next.sessions) };
  }
  if (action.type === 'put-session') {
    return upsertSession(state, action.session);
  }
  if (action.type === 'local-user') {
    return {
      ...appendLocalUser(state, action.sessionId, action.text, action.at),
      lastUserText: action.text,
      lastUserModelProfileId: action.modelProfileId ?? '',
    };
  }
  if (action.type === 'answered') {
    const outcome = outcomeEntryOf(action);
    return {
      ...state,
      sessions: state.sessions.map((session) =>
        session.sessionId === action.sessionId
          ? {
              ...session,
              pendingRequests: withoutRequest(session.pendingRequests, action.requestId),
              requestOutcomes: { ...session.requestOutcomes, [action.requestId]: outcome },
            }
          : session,
      ),
    };
  }
  return applyEnvelope(state, action.envelope);
}

/**
 * 把一次出队压成落点。
 *
 * **没有答案值就还写裸状态串**：形状不变的那一半就真的不变，既有会话状态与
 * 用例里的字面量不必跟着改。
 */
function outcomeEntryOf(action: Extract<LiveAction, { type: 'answered' }>): RequestOutcomeEntry {
  const status = action.status ?? 'answered';
  if (
    action.value === undefined &&
    action.choiceId === undefined &&
    action.choiceIds === undefined &&
    action.approvalScope === undefined
  ) {
    return status;
  }
  return {
    status,
    ...(action.value === undefined ? {} : { value: action.value }),
    ...(action.choiceId === undefined ? {} : { choiceId: action.choiceId }),
    ...(action.choiceIds === undefined ? {} : { choiceIds: action.choiceIds }),
    ...(action.approvalScope === undefined ? {} : { approvalScope: action.approvalScope }),
  };
}

export function upsertSession(state: LiveState, session: UiSession): LiveState {
  const without = state.sessions.filter((item) => item.sessionId !== session.sessionId);
  const transcripts =
    state.transcripts[session.sessionId] === undefined
      ? { ...state.transcripts, [session.sessionId]: emptyTranscript() }
      : state.transcripts;
  return { ...state, sessions: [...without, session], transcripts };
}

function keepSessionTitles(
  current: readonly UiSession[],
  incoming: readonly UiSession[],
): readonly UiSession[] {
  const previous = new Map(current.map((session) => [session.sessionId, session.preview]));
  return incoming.map((session) => {
    if (session.preview !== undefined && session.preview !== '') {
      return session;
    }
    const kept = previous.get(session.sessionId);
    if (kept === undefined || kept === '') {
      return session;
    }
    return { ...session, preview: kept };
  });
}

function isEndedPhase(phase: SessionPhase): boolean {
  return phase === 'idle' || phase === 'error';
}

export function applyEnvelope(state: LiveState, envelope: AgentEnvelope): LiveState {
  if (envelope.type === 'queue') {
    return applyQueueEnvelope(state, envelope.sessionId, envelope.items);
  }
  if (envelope.type === 'session') {
    /*
     * **别的工作区的会话不进这份列表。**
     *
     * 这条信封是广播的（要显示的正是没人打开过的那条），而任务列表这一侧**从来
     * 不按工作区过滤**——它一直靠宿主 `session.list` 按工作区收口。少了这道守卫，
     * 那条收口当初修的病会原样回来：同一屏任务列表里混进属于别处的会话，点进去
     * 是另一个工作区的对话正文。
     *
     * 定时任务恰恰最容易撞上：任务是**用户级**的，每条自带自己的工作区，到点触发时
     * 宿主不会去改"此刻打开的是哪个工作区"。
     *
     * 还没打开任何工作区时（`null`）不挡：那时列表本来就是宿主给什么显示什么。
     */
    if (
      state.openedWorkspaceId !== null &&
      envelope.session.workspaceId !== state.openedWorkspaceId
    ) {
      return state;
    }
    /*
     * **已经在列表里的那条一个字都不动。**
     *
     * 界面手里那份可能已经攒了标题、未决的提问与整段转录，而这条信封给的是一份裸的
     * 会话——它只声称"有这么一条会话"，从不声称自己更新。会撞上的是次序：这条广播
     * 与一次 `session.list` 应答谁先到没有任何东西保证，重连、切工作区都会重列一遍。
     */
    if (state.sessions.some((one) => one.sessionId === envelope.session.sessionId)) {
      return state;
    }
    return upsertSession(state, {
      ...envelope.session,
      // 相位随后由它自己那条 `status` 说；标题要等第一句话进转录才有。
      pendingRequests: [],
    });
  }
  if (envelope.type === 'status') {
    const ended = isEndedPhase(envelope.phase);
    return {
      ...state,
      sessions: state.sessions.map((session) =>
        session.sessionId === envelope.sessionId
          ? {
              ...session,
              phase: envelope.phase,
              // 运行已经结束，提问槽在宿主那边也没人接了：留着作答卡只会让用户
              // 点关闭、选选项、打字全无反应。转录里的 RequestCard 仍在，那是记录。
              ...(ended ? { pendingRequests: [] } : {}),
              /*
               * **宿主报了名单就以名单为准**，压过上面那手按相位的清空，也压过帧攒出
               * 来的那份。
               *
               * **今天这两者产不出冲突**，这一条如实写在这里：运行收场时
               * `requests.dropSession()` 排在 `emitStatus(idle)` 之前（`run-driver.ts`
               * 的 finally），所以"相位已经 ended、槽却还停着"这个组合发不出来。
               *
               * 那么顺序表达的是什么？**优先级**：名单是宿主查出来的事实（`RequestHub`
               * 里还挂着几个槽），相位只是一个推断（"收场了应该就没人接了"）。哪天那条
               * 收场时序变了——它只要有人调换两行就变——赢的应当是事实那一侧。
               */
              ...(envelope.pending === undefined ? {} : { pendingRequests: envelope.pending }),
            }
          : session,
      ),
    };
  }
  /*
   * **外观变更不进这份状态。** 它由 `useAppearanceSync` 单独接（那边要发 RPC 重读
   * 配置），这里只需要不把它当帧去解——不挡的话它会一路走到 `serverFrameOf`，
   * 而那正是"一次协议增补让整页白屏"的经典形状。
   */
  if (envelope.type === 'desktop') {
    return state;
  }
  const frame = serverFrameOf(envelope.frame);
  if (frame === undefined) {
    return state;
  }
  const current = state.transcripts[envelope.sessionId] ?? emptyTranscript();
  /*
   * **工作项树与转录共用同一道去重闸。**
   *
   * 协议的接收半边（`applyWorkDelta`）刻意**不幂等**：对一个已有的项再来一次 `added`
   * 是"两端对不上"的硬证据，它会报失步。而断线重连后服务端把已发过的帧再送一遍是常态
   * （`TranscriptState.seen` 存在的全部理由），另起一套判据的话，一次正常的重连就会把
   * 一棵好端端的树判成失步。判据因此就是转录那一份，一个字不另写。
   */
  const fresh = !current.seen.has(seenKeyOf(frameRunIdOf(frame), frame.seq));
  /*
   * **回放这件事要一路带到投影里。** 历史会话的帧是宿主现投影出来的
   * （`history-replay.ts`），帧头的 `ts` 是此刻、收场那一帧的 `wallMs` 写死 0。
   * 不告诉投影层这一点，昨天那段对话下面会写着「0 毫秒」，而屏幕上毫无破绽。
   */
  const nextTranscript = applyFrameWith(current, frame, { replay: envelope.replay === true });
  const published = publishedLibraryRowOf(frame, envelope.sessionId);
  /*
   * **回放的请求帧不进未决队列。**
   *
   * 点开一条历史会话时 attach 会把内存里的 request 帧再喂一遍。那不是一次还活着
   * 的提问：宿主的应答槽早就按取消兑现了（`RequestHub.dropSession`），入队只会
   * 钉一张关不掉也答不进去的卡。转录里的 `RequestCard` 仍在——那是记录。
   *
   * 判据用宿主给的 `replay`，不用会话相位：**新建会话的相位也是 `idle`**，
   * 按相位猜的那一版把第一个审批请求整个丢掉了。
   */
  const pending: PendingRequest | undefined =
    frame.kind === 'request' && envelope.replay !== true
      ? { id: frame.id, request: frame.request }
      : undefined;
  return {
    ...state,
    transcripts: { ...state.transcripts, [envelope.sessionId]: nextTranscript },
    library: withPublishedArtifact(state.library, published),
    /*
     * **树在这里折**，与转录同一帧、同一处。分两处收帧的话两份记录迟早对不上，
     * 而对不上的形态是面板说"三项在跑"、转录里一项都没有（或者反过来）。
     */
    workTrees: fresh ? foldWorkFrame(state.workTrees, envelope.sessionId, frame) : state.workTrees,
    /*
     * **台账在这里喂**，与转录同一帧。分两处收帧的话，两份记录迟早对不上，
     * 而对不上的形态是诊断页里有一次运行、转录里没有（或者反过来）。
     */
    runs: appendRun(state.runs, envelope.sessionId, frame),
    sessions: state.sessions.map((session) => mergeRequest(session, envelope.sessionId, pending)),
  };
}

function appendLocalUser(
  state: LiveState,
  sessionId: string,
  text: string,
  at: number | undefined,
): LiveState {
  const current = state.transcripts[sessionId] ?? emptyTranscript();
  return {
    ...state,
    lastError: '',
    sessions: state.sessions.map((session) =>
      session.sessionId === sessionId ? { ...session, preview: text } : session,
    ),
    transcripts: {
      ...state.transcripts,
      [sessionId]: {
        ...current,
        rows: [
          ...current.rows,
          {
            id: `local-${current.rows.length}`,
            kind: 'text',
            frozen: true,
            text,
            preview: text,
            seq: current.lastSeq,
            role: 'user',
            /*
             * **这是唯一说得出这一刻的地方。** 协议里没有"用户消息"事件，会话日志里
             * `user.message` 也不带 `at`——重启之后这条气泡由日志投影补回来，那时
             * 时刻就真的没有了，界面据此不摆。这里能记下是因为**用户此刻就在**。
             */
            ...(at === undefined ? {} : { at }),
          },
        ],
      },
    },
  };
}

function mergeRequest(
  session: UiSession,
  sessionId: string,
  pending: PendingRequest | undefined,
): UiSession {
  if (session.sessionId !== sessionId || pending === undefined) {
    return session;
  }
  if (session.pendingRequests.some((item) => item.id === pending.id)) {
    return { ...session, phase: 'needs-input' };
  }
  return {
    ...session,
    phase: 'needs-input',
    pendingRequests: [...session.pendingRequests, pending],
  };
}

/**
 * 解一帧。**解不出来要说出来**。
 *
 * 协议冻结的裁决是"主版本拒收"，而拒收在界面上此前表现成**什么都不发生**：
 * 用户看到的是一条不动的对话，机器上没有任何线索。控制台留一行是这里唯一
 * 能做的事（这一层没有事件出口，也不该为此新造一个）。
 *
 * 对象走 `parseServerFrame`，不再 `JSON.stringify` 再解析一遍——那是 delta
 * 热路径上白烧的一次序列化，而 `@topos/core/protocol` 本来就有对象那一版。
 */
function serverFrameOf(raw: unknown): ServerFrame | undefined {
  const decoded = typeof raw === 'string' ? decodeServerFrame(raw) : parseServerFrame(raw);
  if (decoded.ok) {
    return decoded.frame;
  }
  // eslint-disable-next-line no-console
  console.warn('[topos] 收到一帧解不出来的数据，已丢弃：', decoded.error);
  return undefined;
}

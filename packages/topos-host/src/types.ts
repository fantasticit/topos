import type { AgentRequest, MessageAttachment, UnattendedPreapproval } from '@topos/core';
import type { SummonRef } from '@topos/core/protocol';
import type { PluginSessionPresentation } from '@topos/plugin-contract';

// 类型引用，运行期擦除——`host.ts` 反过来引本文件不会形成真的循环。
import type { ToposHost } from './host.js';
import type { RunBudgetLease } from './budget.js';

export const SESSION_PHASES = ['idle', 'running', 'queued', 'needs-input', 'error'] as const;
export type SessionPhase = (typeof SESSION_PHASES)[number];

/**
 * 控制面收得下的沙箱档位。**与 core 的 `SANDBOX_MODES` 同一套词**。
 *
 * 此前这里只有受限的两档，于是 `danger-full-access` 在 `session.submit` 上被当成
 * 非法参数打回——运行时那侧（`execConfigOf` 的 `confinable`、core 的
 * `resolveSandboxMode`）一直认得它，但桌面端**一次都送不下来**。
 *
 * 收下它不等于纵容它：这是唯一一档不经沙箱接缝的执行（`topos-sandbox` D2），
 * 它也是当前产品缺省（见 `sandboxOf`），但并不绕过独立审批层：标准模式会对
 * 未命中规则的 Shell 精确命令首次询问，且每一次运行都在帧流里留一条告警
 * （`RUN_UNCONFINED_CODE`）。专家配置与插件清单那两处仍然声明不出这一档。
 */
export const SANDBOX_OPTIONS = ['read-only', 'workspace-write', 'danger-full-access'] as const;
export type SandboxOption = (typeof SANDBOX_OPTIONS)[number];

/**
 * 本宿主对沙箱完整性的**部署要求**。
 *
 * 定义在这里而不是在 run driver 里写一个字面量：自检要报的正是「本机拿到的那一档
 * 够不够这次部署要求的」，而两处各写一个常量的下场是**自检说达标、运行时按另一档
 * 装工具**——最能误导人的那种不一致，且没有任何东西会报错。
 */
export const HOST_REQUIRED_ENFORCEMENT = 'partial';

export const DEFAULT_USER_ID = 'local';
export const DEFAULT_MAX_CONCURRENT_RUNS = 4;
export const DEFAULT_MAX_SUBPROCESSES = 8;
export const TOKEN_HEADER = 'x-topos-token';
export const TOKEN_QUERY = 'token';

export interface HostSession {
  readonly presentation?: PluginSessionPresentation;
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly run?: { readonly runId: string; readonly lastSeq: number } | undefined;
  readonly phase: SessionPhase;
  readonly statusRevision?: number;
  /**
   * 这条会话是什么时候开的（epoch 毫秒）。
   *
   * **界面按它排任务列表**：会话 id 是随机 uuid，没有这一位就只能按 id 排，
   * 而那与时间毫无关系——用户实测到的是「归档一条之后，刚建的任务掉到最下面」。
   *
   * 盘上恢复的那些取日志第一份字节的写入时刻；内存里新建的取创建那一刻。
   * **存储后端答不出写入时刻时缺席**（`DocStore.stat` 是可选能力），
   * 缺席即界面自己降级，而不是拿 0 顶上——0 会把它钉在时间轴的开头。
   */
  readonly createdAt?: number;
  /**
   * 这条会话里**第一句用户说的话**（截到两百字，见 `firstUserTextOf`）。
   *
   * 任务列表上那一行要写得出这条任务是干什么的，而会话标识是随机 uuid。界面从前是
   * 从转录里取的——那意味着**列表上每一条都得先把历史拉过来**，开场的代价是整个工作
   * 区的历史（实测十一条会话两千零六十五帧）。这一位让那张清单变成"读一次列表就画得
   * 出来"的静态数据。
   *
   * **是第一句不是最后一句**：标题说的是"这条任务是什么"，而不是"刚才说到哪了"。
   *
   * **一句话都没说过的会话这一位缺席**，不是空串：缺席即"还没有标题"，界面摆占位文案；
   * 空串会被当成"标题就是一个空字符串"。
   */
  readonly title?: string;
  /** 当前会话实际选择的 Agent 或小队；缺席表示未召集。 */
  readonly summon?: SummonRef;
}

/**
 * 一句**还没轮到它跑**的提交。
 *
 * ## 为什么队列里存的不只是那句话
 *
 * 排队的成因有两种，出队的路也因此有两条：这条会话自己正跑着（下一轮接着跑），
 * 或者并发预算被别的会话占满了（预算腾出来时由宿主放行）。后一条路上**没有"上一轮"
 * 可以照抄**——放行它的是宿主，而宿主手里只有这份队列。
 *
 * 少了这几格的后果是排队那句会退回全局默认档案与交互式的权限档：用户在这个会话里
 * 选了乙模型、连发两句，第二句悄悄用了甲；一条无人值守会话里排队的第二句会冒充成
 * 有人在场的运行，可写集合退回整个主目录——而这一切发生在**没有任何人在场**的时候，
 * 沿途一个字都不会说。
 */
/** 已校验过的引擎选择：拥有者插件标识 + 交给它的三格选择（`ref` 原样转交，宿主不解析）。 */
export interface SubmittedEngine {
  readonly owner: string;
  readonly selection: import('@topos/plugin-contract').PluginSessionEngineSelection;
}

export interface InputImages {
  readonly imageAttachmentPaths?: readonly string[];
  readonly imageAttachments?: readonly MessageAttachment[];
}

export interface QueuedInput extends InputImages {
  readonly modelGroupId?: string;
  readonly selectedModel?: import('./model-groups.js').AcceptedModelSelection;
  /** 来自插件提交端口，随队列保留。 */
  readonly pluginSubmission?: true;
  readonly userFrameId?: string | undefined;
  /**
   * 客户端在 `session.submit` 里写给各插件的附注，键为插件标识。宿主不读内容，认领时
   * 只把 `annotations[认领者]` 交给认领者；公开队列项原样回显（这是客户端自己交的数据）。
   */
  readonly annotations?: Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined;
  /**
   * 本句点名的整会话执行引擎。随队列保留：放行时仍只问拥有者，没人认领即拒，不交主模型。
   */
  readonly engine?: SubmittedEngine | undefined;
  /** 认领者把这一句交平台排队时留的私有状态；只交回它自己，不向控制面公开。 */
  readonly claimState?:
    { readonly pluginId: string; readonly state: Readonly<Record<string, unknown>> } | undefined;
  /** 宿主内部续接标记；控制面不接受此字段。 */
  readonly pluginPreparationComplete?: boolean;
  readonly inputId?: string | undefined;
  readonly thinkingSnapshot?: import('./thinking-snapshot.js').ThinkingSnapshot;
  /**
   * 这一项自己的身份。**改序、撤单项、插队全都按它定位，不按下标**——出队随时可能
   * 发生（`claimQueued` 与 `requeueFront` 各有一次），下标会指错人。
   */
  readonly id: string;
  /**
   * 交上来的那一刻（epoch 毫秒），**由宿主给**。
   *
   * 不由客户端给：同一条会话可能开着两个窗口，那一刻是宿主自己的事实，两边必须看到
   * 同一个值。它随队列快照发给界面，用来画那一项的时刻。
   */
  readonly at: number;
  readonly text: string;
  readonly sandboxMode: SandboxOption;
  readonly modelProfileId?: string | undefined;
  /** 见 `RunSubmit.preapproval`。**交互式那几条路一律不带**。 */
  readonly preapproval?: UnattendedPreapproval | undefined;
  /**
   * 插话（`session.steer`）：等当前这一轮在下一次模型调用之前取走。这一轮先收场了就去掉
   * 这一格、按普通排队放行（`run-steer.ts`）。
   */
  readonly delivery?: 'steer' | undefined;
}

/**
 * 队列快照里对外的那一项。
 *
 * 公开身份、正文、时间与客户端自己交的附注。档位、模型档案与预批准不公开——尤其
 * `preapproval`，它是一次无人值守运行的授权，没有任何理由出现在窗口里。
 */
export interface QueuedItem {
  readonly hasImageAttachments?: true;
  readonly annotations?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly id: string;
  readonly text: string;
  readonly at: number;
  /** 尚未并入当前这一轮的插话；缺省即普通排队。 */
  readonly delivery?: 'steer';
}

export type AgentEnvelope =
  | { readonly type: 'attach'; readonly sessionId: string; readonly fromSeq?: number }
  | { readonly type: 'detach'; readonly sessionId: string }
  /**
   * **多了一条会话。**
   *
   * 会话不只由用户在界面上新建：后台能力也可以自己开一条。在这一档之前，协议里
   * 没有任何一句话说得出这件事——
   * `createSession` 只发一条 `status`，而客户端拿它去更新**它已经知道的**那些会话，
   * 认不出的一律丢掉。用户看到的是：后台会话已经创建，任务列表里却什么都没有，
   * **重启客户端才出现**（重启会重新 `session.list` 一次）。
   *
   * **它不是 `frame`**：帧只发给 `attach` 过这条会话的监听器，而这里要说的恰恰是
   * 一条**没有任何人打开过**的会话——按帧那套规矩发，它永远到不了任何客户端。
   *
   * **它也不替代那条 `status`**：这一条说"有这么一条会话、它长这样"，相位随后由
   * `status` 说，两者的发出顺序因此是固定的（先 `session` 后 `status`）。
   */
  | { readonly type: 'session'; readonly session: HostSession }
  | {
      readonly type: 'frame';
      readonly sessionId: string;
      readonly frame: unknown;
      /**
       * 这一帧是**历史回放**，不是刚发生的事。
       *
       * 界面据此决定要不要把一条 `request` 帧当成"还等着人作答"。它自己判不出来：
       * 一条刚建好的会话与一条早就结束的会话，相位都是 `idle`，而按相位猜的那一版
       * 把**活着的**提问当历史丢掉了（实测：新建会话后的第一个审批请求不显示）。
       *
       * 只有宿主知道这件事——回放由它发起（`replayHistoryInto`），而停着的那些槽
       * 也在它手里（`RequestHub`）。
       */
      readonly replay?: boolean;
    }
  /**
   * **一批帧，一条信封。**
   *
   * 装的与 `frame` 是同一种东西、同样按会话作用域投递，区别只在**粒度**：这一条说的
   * 是"下面这些帧属于同一段已经攒好的记录，请一次收完"。
   *
   * 为什么要有它：客户端每收一条信封就更新一次状态、重画一次界面。逐帧发过去，用户
   * 看到的是一段**被重演的历史**——任务列表反复刷新、对话一行一行长出来、当初那次
   * 提问的卡片闪一下又收起来。实测一个装了十一条会话的工作区，开场推来两千零六十五
   * 条信封。攒好的记录没有"正在进行"这一说，一次交完才是它本来的形状。
   *
   * **两个生产者，`replay` 上分得开**（别把这一档整个当成"历史"）：
   *
   *  - 历史投影（`history-replay.ts`）读盘现投影，打 `replay: true`；
   *  - `attach` 补发内存帧（`ToposHost.attach`）——**不打**。那些帧是本进程里真实
   *    发生过的，其中的 `request` 可能还等着人答。
   *
   * 直播那一路仍然逐帧：一帧就是一件刚发生的事，逐条发正是它的本意。
   */
  | {
      readonly type: 'frames';
      readonly sessionId: string;
      readonly frames: readonly unknown[];
      /**
       * **只有历史投影那个生产者打它。** 语义与 `frame` 那一档一字不差，只是按批说一次。
       *
       * 这里从前写着"恒为 `true`"，而 `attach` 补发内存帧成为第二个生产者之后那句就
       * 假了。照那句话去写消费方的下场是：把 `type === 'frames'` 直接当成"这是历史"，
       * 于是补发的那批**还等着人答的** `request` 帧被当历史丢掉。判据只能是这一位。
       */
      readonly replay?: boolean;
    }
  | {
      readonly type: 'status';
      readonly sessionId: string;
      readonly phase: SessionPhase;
      readonly statusRevision?: number;
      readonly reason?: string;
      /**
       * 这一轮是**用户自己叫停的**（按停止、归档会话），不是它自己失败的。
       *
       * 为什么不能只看 `reason`：那一格装的是给人读的一句话，中止与失败都有话说。
       * 而桌面壳要据此决定弹不弹通知——把用户刚刚亲手按下的停止弹成「任务失败」，
       * 是在向一个正看着屏幕的人报告一件他自己做的事，还报错了名字。
       *
       * 缺席就是"不是中止"：旧版本的壳读不到这一格，行为与从前一致。
       */
      readonly stopped?: boolean;
      readonly failedUserFrameId?: string;
      /** 实际执行的用户原文，仅发给订阅会话的客户端。 */
      readonly failedInputText?: string;
      /**
       * 这一轮的执行方收插话（`session.steer`）。只随在飞的相位出现；缺席即不收，界面据此禁用插话。
       */
      readonly steerable?: true;
      /**
       * 此刻**真正还停着**的那些槽。`attach` 快照与回答成功后的广播携带它；普通相位广播可省略。
       *
       * 「还等不等人答」的真相只在 `RequestHub` 手里（兑现了就从 Map 里删了），
       * 而客户端此前是用"我收到过这一帧"去猜的。猜错的方向是固定的：内存帧表
       * 从不清空，`attach` 又把当初那次审批的 `request` 帧原样补发一遍，于是
       * **一条早就答过的审批在重开客户端之后又摆到人面前等着点**。
       *
       * **缺席与空表是两件事。** 缺席的意思是"这个后台服务说不出来"（老版本），
       * 客户端只能维持原样；空表的意思是"我确认一个都没有"，客户端据此清干净。
       * 答过那张卡能不能从屏幕上撤下来，全看这个区别——所以它是可缺省的，
       * 而不是"没有就给空表"。
       */
      readonly pending?: readonly { readonly id: string; readonly request: AgentRequest }[];
    }
  /**
   * **这条会话里有一个本机网页要在预览区打开**（`topos-preview-open-url` D1）。
   *
   * 扩展能力干完活会自己 `open http://127.0.0.1:…`，宿主把那次打开接管下来——命令不执行，
   * 地址走这一条送到界面，由界面用 `iframe` 画出来。
   *
   * **它不是 `frame`**：帧是"这条会话里发生过的一件事"，要按序号去重、要能重放；而这
   * 一条说的是"请把右边那格换成这一页"，是一次**此刻的界面动作**。做成帧的话，重开一条
   * 老会话、历史一重放，当初那些网页会挨个再弹一遍——而它们指向的本机服务多半早就没了。
   *
   * **它按会话作用域投递**（`deliverScoped`，与 `queue` 同一条规矩，不是 `broadcast`）：
   * 地址属于某一条会话，送到一个从没打开过这条会话的窗口没有任何道理。
   *
   * **代价如实说**：因此它不进历史。用户重开这条会话时，右边那格不会自己回来——
   * 转录里那条命令记录还在（工具调用本身照常入日志），但"点一下重新打开"这件事
   * 只在这条会话还开着的时候成立。
   */
  | { readonly type: 'preview'; readonly sessionId: string; readonly url: string }
  /**
   * **这条会话此刻排着哪些还没执行的话**，全量快照。
   *
   * 它**按会话作用域投递**（与 `frame` 同一条规矩，不是 `broadcast`）：里面装的是
   * 用户原文，送到一个从未打开过这条会话的窗口没有任何道理。
   *
   * 全量而不是增量：队列同时有三个改动方——用户（改序/撤/改文本/插队）、泵（出队）、
   * 放行失败时的回填（`requeueFront`）。增量要求三方对同一个序号达成一致，而它们
   * 隔着 `await`；全量快照则天然幂等，重复发一遍不会错。
   *
   * **空表与缺席是两件事**，与上面 `pending` 同一条：空表是「我确认一项都没有」，
   * 客户端据此把本地那份清干净；缺席是「说不出来」（老版本宿主），维持原样。
   */
  | {
      readonly type: 'queue';
      readonly sessionId: string;
      readonly items: readonly QueuedItem[];
      /**
       * 归属插件本代在场、尚未发布过队列快照（宿主重启后的恢复空窗，S-APP-14）：`items` 此刻不作数。
       */
      readonly restoring?: true;
    }
  /** 某个插件资产目录已失效；客户端把主题作为不透明标识并重新读取目录。 */
  | { readonly type: 'catalog'; readonly change: string }
  /** 历史持久提交后的失效通知；丢失后仍须按 revision 重读权威快照。 */
  | {
      readonly type: 'task.history.changed';
      readonly ownerEpoch: string;
      readonly ref: { readonly workspaceId: string; readonly sessionId: string };
      readonly historyRevision: number;
      readonly operationId: string;
      readonly kind: 'edit-last' | 'delete-message' | 'fork' | 'rewind';
      readonly invalidatedSeqs: readonly number[];
      readonly derivedRef?: { readonly workspaceId: string; readonly sessionId: string };
    }
  /**
   * **客户端自己的东西被改了**，现在就去重读一遍。
   *
   * 唯一一条不带 `sessionId` 的信封，而且是刻意的：外观是**整个客户端**的状态，
   * 不属于任何一条会话——按会话发的话，没订阅那条会话的窗口就收不到，而它显示的
   * 仍然是旧主题。
   *
   * 它也不是一条 `frame`：帧要进转录、要按序号去重、要能重放，而"去重读一次配置"
   * 三样都不需要，塞进帧流只会让历史里多出一条谁也读不懂的记录。
   *
   * 不发这一下的后果不是报错，是**改完了界面不变、要重启才看得见**——而在那之前
   * 屏幕上没有任何东西说"改成功了"。
   */
  | { readonly type: 'desktop'; readonly change: 'appearance' };

/**
 * 模型档案的类型**原样取自 core**，本包不另抄一份。
 *
 * 抄一份的下场是两边各加一个字段、且加的不是同一个：桌面端配好的档案在命令行里
 * 少一半，而两边的类型都"看起来对"。
 */
export type { ListedModelProfile, ModelProfile } from '@topos/core';
export type { ModelProfileDoc as ModelDoc } from '@topos/core';

/**
 * 交给 driver 的一次提交。
 *
 * **住在这里而不是 `host.ts`**：那份文件已经顶到 `max-lines` 的 500 行上限，而这两个
 * 类型本来就是宿主与 driver 之间的**协议**，不是宿主的实现细节。`host.ts` 仍然把它们
 * 原样转出，所有既有的 `from './host.js'` 一个字都不用改。
 */
export interface RunSubmit extends InputImages {
  readonly selectedModel?: import('./model-groups.js').AcceptedModelSelection;
  readonly userFrameId?: string | undefined;
  readonly pluginPreparationComplete?: boolean;
  readonly inputId?: string | undefined;
  readonly thinkingSnapshot?: import('./thinking-snapshot.js').ThinkingSnapshot;
  readonly sessionId: string;
  /** 宿主为这一轮独占的并发预算凭证；driver 只可凭此占用与归还自己的格子。 */
  readonly budgetLease: RunBudgetLease;
  readonly text: string;
  /** 用户提交这一轮的时刻；排队等待不会改写它。 */
  readonly at: number;
  readonly sandboxMode: SandboxOption;
  /** 本次点名的模型档案。不给即用全局默认。 */
  readonly modelProfileId?: string | undefined;
  /**
   * **无人值守运行的预先批准**（由发起能力在创建时定下的那一份）。
   *
   * **只有无人值守那条路给它**：交互式提交（控制面 `session.submit`、命令行、桌面端
   * 用户手动提交）一律不给——那些路上有人可问，预批准既无必要也不该存在。
   *
   * 给了它就意味着两件事同时发生：模式来源记成 `preapproval` 而不是冒充"用户当场
   * 点了头"，以及可写集合按 `narrowPolicyForUnattended` 收窄——**宿主那份"整个
   * `$HOME`"（`defaultWritableRootsFor`）进不来**。少了这一格，无人值守作业
   * 就跑在整个主目录可写的策略下，而界面已经反过来向用户承诺了收窄。
   */
  readonly preapproval?: UnattendedPreapproval | undefined;
}

export type RunDriver = (host: ToposHost, submit: RunSubmit) => Promise<void>;

export interface SessionLockRecord {
  readonly sessionId: string;
  readonly owner: 'desktop-host';
  readonly pid: number;
  /**
   * **哪一次进程**持有它（`ToposHost.lifecycleId`）。
   *
   * 只记 pid 不够用，两处会出事：一是强制接管改了锁文件却不通知原持有者，
   * 原持有者一收场就照着自己的名册把别人那把删了；二是 pid 会被系统回收，
   * 顶着旧号的无关进程会把上一次开机留下的锁当自己的删掉。
   *
   * 旧锁文件没有这个字段（`undefined`）——那种锁交还时一律不动，宁可留一把
   * 死锁让下次启动按存活性接管，也不要删掉一把可能是别人的。
   */
  readonly holder?: string;
  readonly acquiredAt: string;
}

export interface JsonRpcRequest {
  readonly jsonrpc: '2.0';
  readonly id: string | number;
  readonly method: string;
  readonly params?: unknown;
}

export interface JsonRpcSuccess {
  readonly jsonrpc: '2.0';
  readonly id: string | number;
  readonly result: unknown;
}

export interface JsonRpcFailure {
  readonly jsonrpc: '2.0';
  readonly id: string | number | null;
  readonly error: { readonly code: number; readonly message: string; readonly data?: unknown };
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcFailure;

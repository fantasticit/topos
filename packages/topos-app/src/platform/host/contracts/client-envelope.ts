/**
 * **线上那些 agent 信封长什么样，以及怎么把它们收进来。**
 *
 * ## 为什么单独一个文件
 *
 * 它和 `live-state.ts` 里的 reducer 是两件事：那边说"收到这件事之后状态变成什么样"，
 * 这边说"线上这一行字算不算一件我认得的事"。两者住在一起时，`live-state.ts` 顶在
 * 有效行上限上，往协议里加一档就得先跟一条 `max-lines` 打一架——而那条上限正是为了
 * 逼出这种拆分。
 *
 * ## 这里的每一档都是**逐字段重建**的
 *
 * 不认识的字段一律不往下传。所以每加一个字段都得在这里补一笔——漏了的形态是宿主那
 * 半边挂上去、reducer 那半边读进来，中间这一关把它整个丢掉，而**全仓一条用例都不会
 * 红**（`replay` 标记就这么在生产里失效过一整轮）。
 */
import {
  pendingRequestsOf,
  type PendingRequest,
} from '@/platform/host/contracts/pending-request.js';
import { queueEnvelopeOf, type QueuedItem } from '@/platform/host/contracts/queued-item.js';
import { isLocalPageUrl } from '@topos/core/protocol';
import type { PluginSessionPresentation } from '@topos/plugin-contract';
import { sessionPresentationOf } from './session-presentation.js';

export type SessionPhase = 'idle' | 'running' | 'queued' | 'needs-input' | 'error';

export type AgentEnvelope =
  | {
      readonly type: 'task.history.changed';
      readonly ref: { workspaceId: string; sessionId: string };
      readonly historyRevision: number;
      readonly ownerEpoch: string;
      readonly operationId?: string;
      readonly kind?: string;
      readonly invalidatedSeqs?: readonly number[];
      readonly derivedRef?: { workspaceId: string; sessionId: string };
    }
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
      /** 归属插件本代尚未发布队列快照（宿主重启后的恢复空窗，S-APP-14）：`items` 此刻不作数。 */
      readonly restoring?: true;
    }
  | {
      readonly type: 'status';
      readonly sessionId: string;
      readonly phase: SessionPhase;
      readonly reason?: string;
      /**
       * 这一轮是**用户自己叫停的**（按停止、撤下排队的话、归档会话），不是它自己失败的。
       *
       * **界面今天一个地方都不读它**——桌面壳走的是另一条通道（`/desktop-events` 的
       * 原样转发），它据此决定弹不弹系统通知。这一笔仍然要挂在这里：本文件的规矩是
       * 白名单重建、每加一个字段都得补一笔，漏了的形态是两头都对、中间这一关把它整个
       * 丢掉，而全仓一条用例都不会红。下一个想在界面上区分「已停止 / 失败」的人，
       * 需要的正是它已经到得了这里。
       */
      readonly stopped?: boolean;
      readonly failedUserFrameId?: string;
      readonly statusRevision?: number;
      readonly failedInputText?: string;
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
      /** 这一轮在跑且收插话（U08）；缺席即不收，界面把「插话」置灰、排队成为默认。 */
      readonly steerable?: true;
    }
  /**
   * **后台服务那边多了一条会话。**
   *
   * 会话不只由用户在这个界面上新建：后台能力也可以自己开一条。
   * 少了这一档，那条任务在列表里根本不出现——`status` 那一条只更新**界面已经知道的**
   * 会话，认不出的一律丢掉，而这条新会话正是认不出的那种。用户看到的是后台会话
   * 已经创建，任务列表里却什么都没有，重启客户端才出现。
   */
  | {
      readonly type: 'session';
      readonly session: {
        readonly engine?: { readonly agent: string; readonly project: string };
        readonly sessionId: string;
        readonly workspaceId: string;
        readonly phase: SessionPhase;
        readonly createdAt?: number;
        readonly presentation?: PluginSessionPresentation;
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
   * **一整段历史，一条信封。**
   *
   * 装的与 `frame` 是同一种东西、走同一套折叠，区别只在**粒度**。它存在的理由全在
   * 这一侧：每收一条信封就折一次状态、重画一次界面，而历史逐帧发过来意味着几百次
   * 重画——用户看到的不是"打开了一段历史"，是"一段历史正在被重演"（对话一行行长
   * 出来、任务列表跟着刷、当初那次提问的卡片闪一下又收起来）。
   */
  | {
      readonly type: 'frames';
      readonly sessionId: string;
      readonly frames: readonly unknown[];
      /**
       * 与 `frame` 那一档同义，只是**按批**说一次。
       *
       * **有两个生产者，别把这一档整个当成"历史"**：读盘投影的那批打它，而 `attach`
       * 补发内存帧的那批不打——后者是真实发生过的帧，其中的 `request` 可能还等着人答。
       */
      readonly replay?: boolean;
    }
  /**
   * **客户端自己的东西被宿主改了**，去重读一遍。
   *
   * 唯一一条不带 `sessionId` 的信封：外观是整个客户端的状态，不属于任何一条会话。
   * 它由外观提供方在用户批准后触发。收不到它的后果
   * 不是报错，是"模型说换好了、屏幕纹丝不动，重启才看得见"。
   */
  | { readonly type: 'desktop'; readonly change: 'appearance' }
  | { readonly type: 'catalog'; readonly change: string }
  /**
   * **这条会话里有一个本机网页要在预览区打开**（`topos-preview-open-url` D1）。
   *
   * 扩展能力干完活会自己开网页，宿主把那次打开接管下来——命令不执行，地址走这一条过来，
   * 由预览区用 `iframe` 画出来。
   *
   * **它不是帧**：帧是"这条会话里发生过的一件事"，要按序号去重、要能重放；这一条说的
   * 是"请把右边那格换成这一页"，是一次此刻的界面动作。做成帧的话，重开一条老会话、
   * 历史一重放，当初那些网页会挨个再弹一遍，而它们指向的本机服务多半早就没了。
   */
  | { readonly type: 'preview'; readonly sessionId: string; readonly url: string };

/**
 * 预览那一档的逐字段重建。
 *
 * **地址要自己再判一次，不因为"宿主发来的"就信它。** 同一条纪律写在 `@topos/core` 的
 * `protocol/presentation.ts`
 * 的文件头上：生产端的类型与消费端的解码器刻意不是同一个，共用等于让界面相信线上的形状。
 * 而这里信错的后果是具体的——这个地址随后会进 `iframe` 的 `src`，还带着本机那一档的
 * 脚本权限。判据读的是 `@topos/core/protocol` 的 `isLocalPageUrl`，与宿主决定"拦不拦"
 * 读的是同一个函数。
 */
function previewEnvelopeOf(body: Record<string, unknown>): AgentEnvelope | undefined {
  const { sessionId, url } = body;
  if (typeof sessionId !== 'string' || typeof url !== 'string' || !isLocalPageUrl(url)) {
    return undefined;
  }
  return { type: 'preview', sessionId, url };
}

function historyChangeDetailsOf(body: Record<string, unknown>) {
  const derived = body.derivedRef as { workspaceId?: unknown; sessionId?: unknown } | undefined;
  return {
    ...(typeof body.operationId === 'string' ? { operationId: body.operationId } : {}),
    ...(typeof body.kind === 'string' ? { kind: body.kind } : {}),
    ...(Array.isArray(body.invalidatedSeqs) &&
    body.invalidatedSeqs.length <= 100000 &&
    body.invalidatedSeqs.every((value) => Number.isSafeInteger(value) && value >= 0)
      ? { invalidatedSeqs: body.invalidatedSeqs as number[] }
      : {}),
    ...(derived && typeof derived.workspaceId === 'string' && typeof derived.sessionId === 'string'
      ? { derivedRef: { workspaceId: derived.workspaceId, sessionId: derived.sessionId } }
      : {}),
  };
}
function historyChangedEnvelopeOf(body: Record<string, unknown>): AgentEnvelope | undefined {
  const ref = body.ref as { workspaceId?: unknown; sessionId?: unknown } | undefined;
  if (
    !ref ||
    typeof ref.workspaceId !== 'string' ||
    typeof ref.sessionId !== 'string' ||
    typeof body.historyRevision !== 'number' ||
    !Number.isSafeInteger(body.historyRevision) ||
    body.historyRevision < 0 ||
    typeof body.ownerEpoch !== 'string'
  ) {
    return undefined;
  }
  return {
    type: 'task.history.changed',
    ...historyChangeDetailsOf(body),
    ref: { workspaceId: ref.workspaceId, sessionId: ref.sessionId },
    historyRevision: body.historyRevision,
    ownerEpoch: body.ownerEpoch,
  };
}

const notificationParsers = new Map<
  unknown,
  (body: Record<string, unknown>) => AgentEnvelope | undefined
>([
  ['catalog', catalogEnvelopeOf],
  ['task.history.changed', historyChangedEnvelopeOf],
]);

export function parseClientEnvelope(raw: unknown): AgentEnvelope | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const body = raw as Record<string, unknown>;
  const notificationParser = notificationParsers.get(body.type);
  if (notificationParser) {
    return notificationParser(body) ?? dropped(body.type);
  }
  if (body.type === 'status') {
    return statusEnvelopeOf(body) ?? dropped(body.type);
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
  if (body.type === 'frames') {
    return framesEnvelopeOf(body) ?? dropped(body.type);
  }
  /*
   * 这两档**认得类型、但可能认不出内容**（形状不对时各自返回 `undefined`）。走同一条
   * 留痕出口，理由与下面那条一字不差：静默丢弃本身没错，一个字都不留才是要命的——
   * 排队条空着、后台创建的会话不出现，而三处同时无声。
   */
  if (body.type === 'queue') {
    return queueEnvelopeOf(body) ?? dropped(body.type);
  }
  if (body.type === 'session') {
    return sessionEnvelopeOf(body.session) ?? dropped(body.type);
  }
  if (body.type === 'desktop' && body.change === 'appearance') {
    return { type: 'desktop', change: 'appearance' };
  }
  if (body.type === 'preview') {
    return previewEnvelopeOf(body) ?? dropped(body.type);
  }
  /*
   * **认不出就丢掉，但留一行痕。**
   *
   * 静默丢弃本身是对的（协议的逃生舱：宿主抬次版本加一档，老客户端不该崩）。要命的是
   * 从前**连一个字都不留**：新后台服务配旧界面时，历史会话渲染成一片空白而三处——界面、
   * 控制台、日志——同时无声。
   *
   * 这条路今天真实可达：后台服务按数据根**单实例**（`single-instance.ts`），第二个应用
   * 实例会连上已经在跑的那一个。所以"先起新版（新后台服务常驻）、再起一个旧构建的界面"
   * 是这个架构下的合法拓扑，开发机上尤其容易撞到。
   */
  return dropped(body.type);
}

function catalogEnvelopeOf(body: Record<string, unknown>): AgentEnvelope | undefined {
  if (typeof body.change !== 'string' || body.change.trim() === '') {
    return undefined;
  }
  return { type: 'catalog', change: body.change };
}

/**
 * 相位那一档的逐字段重建。
 *
 * **未决名单要过这一关，且过关时就校验。** 这一整套是白名单重建的：不认识的字段一律
 * 不往下传，所以每加一个字段都得补一笔——漏了的形态是宿主那半边挂上去、reducer 那半边
 * 读进来，中间这一关把它整个丢掉，而**全仓一条用例都不会红**。
 *
 * 校验走 `pendingRequestsOf` 而不是原样赋值：这条改动的全部前提就是新老混搭，而这份
 * 名单随后要被 `withoutRequest` 与 `answerPayloadOf(request.type)` 拿去用——半截条目会
 * 当场抛在一个与它来路毫无关系的地方。
 *
 * **缺席与空表的区别在这里也必须保住**：字段不在就一个键都不写（老后台服务说不出，
 * 界面维持原样），字段在就给一份清过的表（哪怕是空的，那是"我确认一个都没有"）。
 */
function statusEnvelopeOf(body: Record<string, unknown>): AgentEnvelope | undefined {
  if (typeof body.sessionId !== 'string' || typeof body.phase !== 'string') {
    return undefined;
  }
  return {
    type: 'status',
    sessionId: body.sessionId,
    phase: body.phase as SessionPhase,
    ...(typeof body.reason === 'string' ? { reason: body.reason } : {}),
    ...(typeof body.statusRevision === 'number' ? { statusRevision: body.statusRevision } : {}),
    ...(body.stopped === true ? { stopped: true } : {}),
    ...(typeof body.failedUserFrameId === 'string'
      ? { failedUserFrameId: body.failedUserFrameId }
      : {}),
    ...(typeof body.failedInputText === 'string' ? { failedInputText: body.failedInputText } : {}),
    ...(body.pending === undefined ? {} : { pending: pendingRequestsOf(body.pending) }),
    ...(body.steerable === true ? { steerable: true as const } : {}),
  };
}

/**
 * 批量那一档的逐字段重建。**它同样得在这里挂一笔**，理由与 `replay` 标记一字不差：
 * 漏了的形态是宿主那半边发着、reducer 那半边读着，中间这一关把它整个丢掉，而两头
 * 各自的用例全绿。这一次漏掉的后果更狠：历史会话点进去是**一片空白**。
 *
 * 帧列表不是数组就整条丢掉，不放一个半截的信封走下去：`applyEnvelope` 会对它 `reduce`，
 * 而一个字符串 reduce 出来的是逐字符喂帧。
 */
function framesEnvelopeOf(body: Record<string, unknown>): AgentEnvelope | undefined {
  if (typeof body.sessionId !== 'string' || !Array.isArray(body.frames)) {
    return undefined;
  }
  return {
    type: 'frames',
    sessionId: body.sessionId,
    frames: body.frames,
    ...(body.replay === true ? { replay: true } : {}),
  };
}

/** 丢一条信封，并留下这个进程里唯一的痕迹。**永远返回 `undefined`**，供调用方直接转出。 */
function dropped(type: unknown): undefined {
  // eslint-disable-next-line no-console
  console.warn('[topos] 收到一条认不出的信封，已丢弃：', type);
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
  const engine =
    typeof one.engine === 'object' && one.engine !== null
      ? (one.engine as Record<string, unknown>)
      : {};
  if (typeof one.sessionId !== 'string' || typeof one.workspaceId !== 'string') {
    return undefined;
  }
  const presentation = sessionPresentationOf(one.presentation);
  return {
    type: 'session',
    session: {
      ...(presentation === undefined ? {} : { presentation }),
      ...(typeof engine.agent === 'string' && typeof engine.project === 'string'
        ? { engine: { agent: engine.agent, project: engine.project } }
        : {}),
      sessionId: one.sessionId,
      workspaceId: one.workspaceId,
      phase: typeof one.phase === 'string' ? (one.phase as SessionPhase) : 'idle',
      // **不是数字就当没有**，不拿 0 顶上：0 会把这条任务钉死在时间轴的开头，
      // 于是一条刚触发的后台会话排到列表最下面（与 `host-parse.ts` 同一条）。
      ...(typeof one.createdAt === 'number' ? { createdAt: one.createdAt } : {}),
    },
  };
}

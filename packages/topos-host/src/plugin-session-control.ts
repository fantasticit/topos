/**
 * **会话控制端口的宿主一半（U19）。**
 *
 * 一句输入被某个插件认领之后，这条会话的相位、提问、停止与（可选的）队列快照由认领者
 * 经本端口汇报；宿主只记「这条会话此刻归谁」并照做，不认识认领者是谁、为什么认领。
 *
 * 规矩只有一条：**除 `adopt` 外，每个方法只对调用方自己持有的会话生效**——别的插件拿着
 * 自己的端口改不了这条会话的相位、停不住它的提问、也接管不了它的队列。插件这一代排空时
 * 它持有的会话一并交还平台（相位落回 idle、停着的提问撤掉、队列回到平台那一份）。
 *
 * 身份由插件运行时按贡献记录传进来，代是否仍在运行也由那一侧复验。
 */
import { randomUUID } from 'node:crypto';

import type {
  PluginIdentity,
  PluginSessionControl,
  PluginSessionQueueItem,
  PluginSessionRef,
} from '@topos/plugin-node-api';

import type { RunStatus } from '@topos/core/protocol';

import type { ToposHost } from './host.js';
import { askPluginPermission } from './plugin-session-permission.js';
import {
  closeToolRuntimes,
  pluginSessionTools,
  type ToolAccessClaim,
} from './plugin-session-tools.js';
import { closeClaimTurn, openClaimTurn, type ClaimTurn } from './plugin-session-turn.js';
import { drainAfterRun, publicQueueItems } from './run-queue.js';
import type { QueuedItem } from './types.js';

export class PluginSessionNotOwnedError extends Error {
  readonly code = 'PLUGIN_SESSION_NOT_OWNED';

  constructor(pluginId: string, sessionId: string) {
    super(`插件 ${pluginId} 没有持有会话 ${sessionId}，不能改它的状态。`);
    this.name = 'PluginSessionNotOwnedError';
  }
}

export class PluginSessionUnavailableError extends Error {
  readonly code = 'PLUGIN_SESSION_UNAVAILABLE';

  constructor(sessionId: string, reason: string) {
    super(`会话 ${sessionId} 此刻不能被接管：${reason}`);
    this.name = 'PluginSessionUnavailableError';
  }
}

interface SessionClaim extends ToolAccessClaim {
  readonly pluginId: string;
  queue?: readonly QueuedItem[];
  readonly userFrameIds: Map<string, string>;
  readonly stops: Set<(reason: string) => void>;
  /** 按轮认领时这一轮的运行记账；整会话持有与 `adopt` 接管的认领没有。 */
  turn?: ClaimTurn;
}

interface ClaimTable {
  readonly sessions: Map<string, SessionClaim>;
}

const tables = new WeakMap<ToposHost, ClaimTable>();

function tableOf(host: ToposHost): ClaimTable {
  let table = tables.get(host);
  if (table === undefined) {
    table = { sessions: new Map() };
    tables.set(host, table);
    // 插件这一代排空：它持有的会话一并交还平台。
    host.pluginContributions?.onDrain((plugin) => releaseAll(host, plugin.id));
  }
  return table;
}

/** 这条会话此刻的认领者；没有即平台自己（或主模型）在管。 */
export function sessionClaimantOf(host: ToposHost, sessionId: string): string | undefined {
  return tables.get(host)?.sessions.get(sessionId)?.pluginId;
}

/**
 * 归属者在**没有认领**这条会话时发布的快照（例如宿主重启后、会话还没打开、它一激活就先报一份）。
 * 只按会话记、带发布者；读的时候只认与日志归属事实相同的那一位——别的插件报了也不作数。
 */
const heldSnapshots = new WeakMap<ToposHost, Map<string, Map<string, readonly QueuedItem[]>>>();

/**
 * 本进程里对这条会话发布过队列（报快照或撤回都算）的插件。撤回快照即「不另管队列、平台那份为准」，
 * 也是一次答复——只看「手里有没有快照」会把撤回误判成「还没报」，恢复空窗永远收不了。
 */
const answeredQueues = new WeakMap<ToposHost, Map<string, Set<string>>>();

function markQueueAnswered(host: ToposHost, sessionId: string, pluginId: string): void {
  let table = answeredQueues.get(host);
  if (table === undefined) {
    table = new Map();
    answeredQueues.set(host, table);
  }
  let plugins = table.get(sessionId);
  if (plugins === undefined) {
    plugins = new Set();
    table.set(sessionId, plugins);
  }
  plugins.add(pluginId);
}

function heldSnapshotTable(host: ToposHost) {
  let table = heldSnapshots.get(host);
  if (table === undefined) {
    table = new Map();
    heldSnapshots.set(host, table);
  }
  return table;
}

/** 认领者发布的队列快照（没有认领时退到归属者发布的那一份）；`undefined` 即平台队列。 */
export function publishedQueueOf(
  host: ToposHost,
  sessionId: string,
): readonly QueuedItem[] | undefined {
  const claimed = tables.get(host)?.sessions.get(sessionId)?.queue;
  if (claimed !== undefined) {
    return claimed;
  }
  // 按发布者分开记：别的插件报的覆盖不了归属者那一份。
  const holder = holders.get(host)?.get(sessionId);
  return holder === undefined ? undefined : heldSnapshots.get(host)?.get(sessionId)?.get(holder);
}

/** 平台在一句输入被认领时记下认领者；不经插件端口，插件无从自报。 */
/** 日志里读到或刚写下的会话归属；只用来拦住别的插件接管，判据的权威仍是日志。 */
const holders = new WeakMap<ToposHost, Map<string, string>>();

export function rememberSessionHolder(host: ToposHost, sessionId: string, pluginId: string): void {
  let table = holders.get(host);
  if (table === undefined) {
    table = new Map();
    holders.set(host, table);
  }
  table.set(sessionId, pluginId);
}

/**
 * **宿主重启后的恢复空窗（S-APP-14，主会话裁定 ④，平台推断、零契约改动）**：这条会话的归属插件
 * 本代在场、却还没就队列答复过（报快照或撤回）。归属者自带队列时平台手里那一份不作数——此刻说
 * 「没有排队」是假话，界面据此画「正在恢复」占位，首个答复一到原位替换。
 */
export function queueRestoringOf(host: ToposHost, sessionId: string): boolean {
  const holder = holders.get(host)?.get(sessionId);
  const registry = host.pluginContributions;
  if (
    holder === undefined ||
    registry === undefined ||
    publishedQueueOf(host, sessionId) ||
    answeredQueues.get(host)?.get(sessionId)?.has(holder) === true
  ) {
    return false;
  }
  return registry
    .list('session-input')
    .some(
      (record) =>
        record.plugin.id === holder && registry.generationState(record.plugin) === 'active',
    );
}

/** 这条会话的队列快照信封：归属者发布过的优先，否则平台队列；恢复空窗时带 `restoring`。 */
export function queueEnvelopeOf(host: ToposHost, sessionId: string) {
  const items = publicQueueItems(
    publishedQueueOf(host, sessionId) ?? host.sessions.queueOf(sessionId),
  );
  return {
    type: 'queue' as const,
    sessionId,
    items,
    ...(queueRestoringOf(host, sessionId) ? { restoring: true as const } : {}),
  };
}

function heldByOther(host: ToposHost, sessionId: string, pluginId: string): boolean {
  const holder = holders.get(host)?.get(sessionId);
  return holder !== undefined && holder !== pluginId;
}

export function recordSessionClaim(
  host: ToposHost,
  sessionId: string,
  pluginId: string,
): SessionClaim {
  const table = tableOf(host);
  const current = table.sessions.get(sessionId);
  if (current?.pluginId === pluginId) {
    return current;
  }
  if (current !== undefined) {
    release(host, sessionId, current);
  }
  const claim: SessionClaim = {
    pluginId,
    stops: new Set(),
    asks: new Set(),
    permissions: new AbortController(),
    permissionTail: Promise.resolve(),
    toolRuntimes: new Map(),
    userFrameIds: new Map(),
  };
  table.sessions.set(sessionId, claim);
  return claim;
}

/**
 * 按轮认领：在认领者 `start` 之前开这一轮（发运行开始帧）。插件的呈现帧带同一个 `runId`，
 * 收场时由 `settled` 关上；认领被平台收回时按中止或失败关上，不留一轮永远在跑的。
 */
export function beginClaimTurn(
  host: ToposHost,
  sessionId: string,
  claim: SessionClaim,
  runId: string,
): void {
  const workspaceId = host.sessions.require(sessionId).workspaceId;
  // 上一轮没收场就又认领了一句（认领者本该排队）：上一轮按中止关上，不留两轮同时开着。
  abandonTurn(host, sessionId, claim, 'interrupted');
  claim.turn = openClaimTurn(host, sessionId, workspaceId, runId);
}

/** 摘下这一轮的记账交给调用方关；摘一次即空，重复收场不会记两条。 */
function takeTurn(claim: SessionClaim): ClaimTurn | undefined {
  const turn = claim.turn;
  delete claim.turn;
  return turn;
}

/** 不经 `settled` 收回的一轮：照样记收场，失败只留在日志层面，不打断收回本身。 */
function abandonTurn(host: ToposHost, sessionId: string, claim: SessionClaim, status: RunStatus) {
  const turn = takeTurn(claim);
  if (turn !== undefined) {
    void closeClaimTurn(host, sessionId, turn, claim.pluginId, status).catch(() => undefined);
  }
}

/** 认领者的 `start` 当场失败：平台收回这条会话，不留一个没人汇报的认领。 */
export function releaseSessionClaim(host: ToposHost, sessionId: string): void {
  const claim = tables.get(host)?.sessions.get(sessionId);
  if (claim !== undefined) {
    release(host, sessionId, claim, 'error');
  }
}

function release(
  host: ToposHost,
  sessionId: string,
  claim: SessionClaim,
  status: RunStatus = 'interrupted',
): void {
  const table = tables.get(host);
  if (table?.sessions.get(sessionId) !== claim) {
    return;
  }
  table.sessions.delete(sessionId);
  abandonTurn(host, sessionId, claim, status);
  // 停着的槽按类型兑现：审批槽用输入取消兑现不了，会一直挂着。审批卡撤下后广播最新待答名单。
  for (const id of claim.asks) {
    if (host.requests.get(id)?.request.type === 'permission') {
      host.answerRequest(sessionId, id, { type: 'permission', decision: 'cancelled' });
    } else {
      host.requests.answer(sessionId, id, { type: 'input', outcome: 'cancelled' });
    }
  }
  claim.asks.clear();
  // 还在等、排着队的权限申请与工具调用一律以取消结算；放行后复核也据此不再放行。
  claim.permissions.abort();
  closeToolRuntimes(claim);
  if (claim.queue !== undefined && host.sessions.get(sessionId) !== undefined) {
    host.emitQueue(sessionId);
  }
}

function releaseAll(host: ToposHost, pluginId: string): void {
  for (const [sessionId, claim] of [...(tables.get(host)?.sessions ?? [])]) {
    if (claim.pluginId !== pluginId) {
      continue;
    }
    release(host, sessionId, claim);
    if (host.sessions.get(sessionId) !== undefined) {
      host.emitStatus(sessionId, 'idle', undefined, true);
      drainAfterRun(host, sessionId);
    }
  }
}

function ownedClaim(host: ToposHost, pluginId: string, session: PluginSessionRef) {
  const claim = tables.get(host)?.sessions.get(session.sessionId);
  return claim?.pluginId === pluginId &&
    host.sessions.get(session.sessionId)?.workspaceId === session.workspaceId
    ? claim
    : undefined;
}

function requireOwned(host: ToposHost, pluginId: string, session: PluginSessionRef): SessionClaim {
  const claim = ownedClaim(host, pluginId, session);
  if (claim === undefined) {
    throw new PluginSessionNotOwnedError(pluginId, session.sessionId);
  }
  return claim;
}

function adopt(host: ToposHost, pluginId: string, session: PluginSessionRef): void {
  if (ownedClaim(host, pluginId, session) !== undefined) {
    return;
  }
  const record = host.sessions.get(session.sessionId);
  if (record?.workspaceId !== session.workspaceId) {
    throw new PluginSessionUnavailableError(session.sessionId, '会话不在这台宿主上。');
  }
  const claimant = sessionClaimantOf(host, session.sessionId);
  if (claimant !== undefined || heldByOther(host, session.sessionId, pluginId)) {
    throw new PluginSessionNotOwnedError(pluginId, session.sessionId);
  }
  if (record.phase !== 'idle' && record.phase !== 'error') {
    throw new PluginSessionUnavailableError(session.sessionId, '平台正在处理这条会话。');
  }
  recordSessionClaim(host, session.sessionId, pluginId);
}

function bindStops(host: ToposHost, sessionId: string, claim: SessionClaim): void {
  host.sessions.bindAbort(sessionId, (reason) => {
    // 先撤停着的提问，再通知认领者：它收场时不会再等一张没人能答的卡。
    host.requests.dropSession(sessionId);
    claim.asks.clear();
    // 排着队还没出卡的权限申请随停止一并取消；之后的新申请换一个新信号，不受这次停止影响。
    claim.permissions.abort();
    claim.permissions = new AbortController();
    for (const listener of [...claim.stops]) {
      listener(reason);
    }
  });
}

function publicItems(items: readonly PluginSessionQueueItem[]): readonly QueuedItem[] {
  return Object.freeze(items.map(({ id, text, at }) => Object.freeze({ id, text, at })));
}

/**
 * 没认领这条会话时发布队列快照：只给**归属者**留这条路（宿主重启后它一激活就先报一份，界面的
 * 「正在恢复」占位据此原位替换）。归属此刻还不知道（会话没打开、日志没读）时先记下，读时再按日志
 * 归属核对；已知归属是别的插件即拒。
 */
function publishHeld(
  host: ToposHost,
  pluginId: string,
  session: PluginSessionRef,
  items: readonly PluginSessionQueueItem[] | undefined,
): void {
  const holder = holders.get(host)?.get(session.sessionId);
  // 别的插件此刻认领着、或归属已知是别的插件：都拒——这条路只给（可能的）归属者在无人认领时用。
  if (
    (holder !== undefined && holder !== pluginId) ||
    sessionClaimantOf(host, session.sessionId) !== undefined
  ) {
    throw new PluginSessionNotOwnedError(pluginId, session.sessionId);
  }
  const table = heldSnapshotTable(host);
  let byPlugin = table.get(session.sessionId);
  if (byPlugin === undefined) {
    byPlugin = new Map();
    table.set(session.sessionId, byPlugin);
  }
  if (items === undefined) {
    byPlugin.delete(pluginId);
  } else {
    byPlugin.set(pluginId, publicItems(items));
  }
  markQueueAnswered(host, session.sessionId, pluginId);
  if (
    holder === pluginId &&
    host.sessions.get(session.sessionId)?.workspaceId === session.workspaceId
  ) {
    host.emitQueue(session.sessionId);
  }
}

/** 认领中的会话交给权限申请与工具访问的那份作用域；不在认领中即抛。 */
function ownedScope(host: ToposHost, plugin: PluginIdentity, session: PluginSessionRef) {
  const claim = requireOwned(host, plugin.id, session);
  return {
    host,
    plugin,
    session,
    claim,
    /** 这条会话此刻是否仍归这次认领、且仍在原工作区。 */
    stillOwned: () => ownedClaim(host, plugin.id, session) === claim,
  };
}

/** 按插件身份签发会话控制端口；插件运行时把它绑进生命周期上下文。 */
export function createPluginSessionControl(
  host: ToposHost,
  plugin: PluginIdentity,
): PluginSessionControl {
  const pluginId = plugin.id;
  return Object.freeze({
    adopt: (session: PluginSessionRef) => adopt(host, pluginId, session),
    owns: (session: PluginSessionRef) => ownedClaim(host, pluginId, session) !== undefined,
    setPhase(session, phase, options = {}) {
      const claim = requireOwned(host, pluginId, session);
      const failedUserFrameId =
        options.failedInputId === undefined ||
        options.error === undefined ||
        options.cancelled === true
          ? undefined
          : claim.userFrameIds.get(options.failedInputId);
      host.emitStatus(
        session.sessionId,
        phase,
        options.error,
        options.cancelled,
        failedUserFrameId,
        failedUserFrameId === undefined ? undefined : options.failedInputText,
      );
    },
    async ask(session, request) {
      const claim = requireOwned(host, pluginId, session);
      const id = randomUUID();
      const journal = host.journalOf(session.sessionId, randomUUID());
      claim.asks.add(id);
      const answer = host.requests.parkInput(session.sessionId, id, request);
      host.emitFrame(session.sessionId, journal.request(id, request));
      host.emitStatus(session.sessionId, 'needs-input');
      try {
        return await answer;
      } finally {
        claim.asks.delete(id);
      }
    },
    async askPermission(session, request, options) {
      return askPluginPermission(ownedScope(host, plugin, session), request, options);
    },
    tools: (session, options) => pluginSessionTools(ownedScope(host, plugin, session), options),
    onStop(session, listener) {
      const claim = requireOwned(host, pluginId, session);
      claim.stops.add(listener);
      bindStops(host, session.sessionId, claim);
      return () => {
        claim.stops.delete(listener);
      };
    },
    publishQueue(session, items) {
      const claim = ownedClaim(host, pluginId, session);
      if (claim === undefined) {
        publishHeld(host, pluginId, session, items);
        return;
      }
      heldSnapshots.get(host)?.get(session.sessionId)?.delete(pluginId);
      markQueueAnswered(host, session.sessionId, pluginId);
      if (items === undefined) {
        delete claim.queue;
      } else {
        claim.queue = publicItems(items);
      }
      host.emitQueue(session.sessionId);
    },
    settled(session, settlement) {
      const claim = requireOwned(host, pluginId, session);
      const turn = takeTurn(claim);
      const finish = () => {
        release(host, session.sessionId, claim);
        drainAfterRun(host, session.sessionId);
      };
      if (turn === undefined) {
        // 没有按轮记账（整会话持有、adopt 接管）：与从前一样当场收回。
        finish();
        return Promise.resolve();
      }
      // 先记这一轮的收场（落盘、再发结束帧），再放行下一句：下一轮的用户消息不得抢在收场记账之前。
      // 收场记账写不进日志时结束帧照发（见 closeClaimTurn），认领照样收回，不把失败抛给收场方。
      return closeClaimTurn(host, session.sessionId, turn, pluginId, settlement?.status ?? 'ok')
        .catch(() => undefined)
        .then(finish);
    },
  } satisfies PluginSessionControl);
}

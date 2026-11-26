/**
 * **把一个历史会话的日志投影成帧，补给刚订阅上来的客户端。**
 *
 * 会话表是纯内存的（见 `session-table.ts`），进程一重启就空了；而
 * `<ws>/sessions/` 底下那些日志字节全都还在。`attach` 只发内存里的帧，于是用户
 * 重开客户端、从列表里点开昨天那个会话，看到的是**一片空白**——列表里明明列着它。
 *
 * 投影用的是 core 的 `replayEvents`，和 `topos replay` 同一套：同一段历史在命令行
 * 和桌面端必须长得一样。
 *
 * ## 三条边界
 *
 *  1. **磁盘与内存按接管边界切开**。只投影重启前的日志前缀，本进程帧作为后缀补齐。
 *  2. **只发给发起 attach 的那个监听器**，不广播、不进 `rememberFrame`。这不是一次
 *     新的运行，别人不该收到；记进已发序号表更会让之后真的那次运行发不出帧。
 *  3. **日志读不出来就安静收场**。会话不存在、工作区被删、字节坏了——这些都不该让
 *     整个客户端起不来，代价至多是这一个会话显示为空。
 */
import {
  openSessionLog,
  replayEvents,
  toolPresentationMaterializationSnapshot,
  type ToolPresentationMaterializationStatus,
} from '@topos/core';
import type { SessionEvent, WorkspaceContext } from '@topos/core';
import { createServerJournal, uiPresentationOf } from '@topos/core/protocol';

import { keepLatestPending } from './pending-coalesce.js';
import type { AgentEnvelope } from './types.js';

/** 回放帧用的运行标识。**必须与真实运行区分得开**：见下面那段关于去重的说明。 */
export function replayRunIdOf(sessionId: string): string {
  return `replay-${sessionId}`;
}

export interface HistoryReplayOptions {
  readonly workspace: WorkspaceContext;
  readonly sessionId: string;
  /** 只补到这条日志序号；后面的内容由本进程内存帧补。 */
  readonly throughSeq?: number;
  readonly emit: (envelope: AgentEnvelope) => boolean;
}

export interface HistoricalPrefixOptions {
  readonly enabled: boolean;
  readonly workspaceId: string | null | undefined;
  readonly workspaceOf: (workspaceId: string) => Promise<WorkspaceContext>;
  readonly sessionId: string;
  readonly throughSeq?: number;
  readonly emit: (envelope: AgentEnvelope) => boolean;
}

export interface HistoryReplaySnapshot {
  readonly tail: number;
  readonly materializationStatus: ToolPresentationMaterializationStatus;
}

/** 工作区打不开或会话不存在时安静降级；历史恢复不能拖垮整个客户端。 */
export async function replayHistoricalPrefix(
  options: HistoricalPrefixOptions,
): Promise<HistoryReplaySnapshot | undefined> {
  if (!options.enabled || options.workspaceId === null || options.workspaceId === undefined) {
    return undefined;
  }
  let workspace: WorkspaceContext;
  try {
    workspace = await options.workspaceOf(options.workspaceId);
  } catch {
    return undefined;
  }
  return replayHistoryInto({
    workspace,
    sessionId: options.sessionId,
    ...(options.throughSeq === undefined ? {} : { throughSeq: options.throughSeq }),
    emit: options.emit,
  });
}

/**
 * 读日志、投影，把整段历史**装进一条信封**发给 `emit`。
 *
 * 帧序号由一份**临时的**服务端日志本重新编号，运行标识是 `replay-<sessionId>`。
 * 客户端的去重按运行分组（见 `transcript-model.ts`），所以这批帧不会和之后那次
 * 真实运行的第 1 号帧互相顶掉。
 *
 * ## 为什么是一条信封，不是几百条
 *
 * 这里从前逐帧 `emit`。帧的内容与顺序都没错，错的是**粒度**：客户端每收一条信封
 * 就折一次状态、重画一次界面，于是用户重开应用看到的是一段被**重演**的历史——
 * 任务列表反复刷新、对话一行一行长出来、当初那次提问的卡片闪一下又收起来。实测
 * 一个装了十一条会话的工作区，开场推来两千零六十五条信封。
 *
 * 历史是已经发生完的事实，没有"正在进行"这一说：一次交完才是它本来的形状。客户端
 * 那一侧对应地一次折完、只重画一次（`live-state.ts` 的 `frames` 档）。
 */
export async function replayHistoryInto(
  options: HistoryReplayOptions,
): Promise<HistoryReplaySnapshot | undefined> {
  const { workspace, sessionId, emit } = options;
  let records;
  try {
    records = await openSessionLog({ store: workspace.events, sessionId }).records();
  } catch {
    return undefined;
  }
  const throughSeq = options.throughSeq;
  const historical =
    throughSeq === undefined ? records : records.filter((record) => record.seq <= throughSeq);
  if (historical.length === 0) {
    return undefined;
  }
  const journal = createServerJournal({ runId: replayRunIdOf(sessionId) });
  const frames = replayEvents(compactPresentationPending(historical), {
    preserveRunScope: true,
  }).map((event) => journal.event(event));
  const envelopes: readonly AgentEnvelope[] = [{ type: 'frames', sessionId, frames, replay: true }];
  if (!envelopes.every((envelope) => emit(envelope))) {
    return undefined;
  }
  return {
    tail: historical.at(-1)!.seq,
    materializationStatus: toolPresentationMaterializationSnapshot(historical).status,
  };
}

/**
 * 历史只需保留每次工具调用最后的参数接收进度，原日志保持完整。
 *
 * 规矩本身在 `pending-coalesce.ts`——**内存直连那条路用的是同一个**，两条路差一个
 * 字都会让同一段历史在"刚跑完"与"重开应用"两种打开方式下长得不一样。判据只看事件上
 * 封存的 `agent-events` 展示判定（单帧的那种），不认识也不问是哪个插件写的。
 */
export function compactPresentationPending<T extends { value: SessionEvent }>(
  records: readonly T[],
): T[] {
  return keepLatestPending(
    records,
    (row) => {
      const event = row.value;
      if (event.type !== 'extension') {
        return undefined;
      }
      const sealed = uiPresentationOf(event.uiPresentation);
      return sealed?.kind === 'agent-events' && sealed.events.length === 1
        ? sealed.events[0]
        : undefined;
    },
    (row) => {
      const sealed =
        row.value.type === 'extension' ? uiPresentationOf(row.value.uiPresentation) : undefined;
      return sealed?.kind === 'agent-events' ? sealed.runId : undefined;
    },
  );
}

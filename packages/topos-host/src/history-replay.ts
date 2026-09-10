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
 *  1. **内存里有帧就不投影**。那是正在跑的直播，补一份历史进去等于内容翻倍。
 *  2. **只发给发起 attach 的那个监听器**，不广播、不进 `rememberFrame`。这不是一次
 *     新的运行，别人不该收到；记进已发序号表更会让之后真的那次运行发不出帧。
 *  3. **日志读不出来就安静收场**。会话不存在、工作区被删、字节坏了——这些都不该让
 *     整个客户端起不来，代价至多是这一个会话显示为空。
 */
import { openSessionLog, replayEvents } from '@topos/core';
import { projectConversationReplay } from '@topos/plugin-external-agent';
import type { WorkspaceContext } from '@topos/core';
import { createServerJournal } from '@topos/core/protocol';

import type { AgentEnvelope } from './types.js';

/** 回放帧用的运行标识。**必须与真实运行区分得开**：见下面那段关于去重的说明。 */
export function replayRunIdOf(sessionId: string): string {
  return `replay-${sessionId}`;
}

export interface HistoryReplayOptions {
  readonly workspace: WorkspaceContext;
  readonly sessionId: string;
  readonly emit: (envelope: AgentEnvelope) => void;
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
export async function replayHistoryInto(options: HistoryReplayOptions): Promise<void> {
  const { workspace, sessionId, emit } = options;
  let records;
  try {
    records = await openSessionLog({ store: workspace.events, sessionId }).records();
  } catch {
    return;
  }
  if (records.length === 0) {
    return;
  }
  const journal = createServerJournal({ runId: replayRunIdOf(sessionId) });
  const frames = replayEvents(compactExternalPending(records), {
    projectExtension: projectConversationReplay,
  }).map((event) => journal.event(event));
  emit({ type: 'frames', sessionId, frames, replay: true });
}

/** 历史只需保留每次工具调用最后的参数接收进度，原日志保持完整。 */
export function compactExternalPending<T extends { value: import('@topos/core').SessionEvent }>(
  records: readonly T[],
): T[] {
  const latest = new Map<string, T>();
  for (const row of records) {
    const event = row.value;
    if (event.type !== 'extension' || event.extType !== 'topos.external-agent.frame') {
      continue;
    }
    const frame = event.payload.event as import('@topos/core/protocol').AgentEvent;
    if (frame?.type === 'tool.pending') {
      latest.set(frame.callId, row);
    }
  }
  return records.filter((row) => {
    const event = row.value;
    if (event.type !== 'extension' || event.extType !== 'topos.external-agent.frame') {
      return true;
    }
    const frame = event.payload.event as import('@topos/core/protocol').AgentEvent;
    return frame?.type !== 'tool.pending' || latest.get(frame.callId) === row;
  });
}

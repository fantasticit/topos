/**
 * 后台进程那两条控制面方法的客户端一侧。
 *
 * ## 为什么要过一道闸
 *
 * 回来的那份 JSON 是**另一个进程**给的。一条形状不对的记录不该让整节渲染炸掉
 * （屏幕上会是一块白），也不该被当成一条真的进程摆上屏（那是一句假话）。
 * 所以：**认得出的留下，认不出的丢掉**，与同类的 `board-parse.ts` 同一条规矩。
 *
 * ## 但失败要原样往上抛
 *
 * 这一层**不吞异常**。「宿主没答复」与「这条会话上一条后台进程都没有」在屏幕上同形
 * （两者都是空），而它们的下一步完全不同：前者要让用户知道并给他一个重试，后者连这
 * 一节都不该渲染。把失败吞成空清单，等于让一个坏掉的连接看起来像一台干净的机器。
 * 同类的那一份为同一件事写过同一段话，且那次的代价是实测出来的。
 */
import type { BackgroundProcessSnapshot } from '@/features/conversation/model/activity/background-processes.js';
import { asRows } from '@/shared/lib/parse-rows.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

/**
 * 一条记录认不认得出。**四样必填全对才算数**：少了命令那一格，这一行在屏幕上就是
 * 一个空壳——而这一节存在的全部理由就是把命令摆出来。
 */
function asSnapshot(row: unknown): BackgroundProcessSnapshot | undefined {
  if (typeof row !== 'object' || row === null) {
    return undefined;
  }
  const body = row as {
    id?: unknown;
    command?: unknown;
    status?: unknown;
    startedAt?: unknown;
    exitCode?: unknown;
    reason?: unknown;
  };
  if (
    typeof body.id !== 'string' ||
    typeof body.command !== 'string' ||
    typeof body.status !== 'string' ||
    typeof body.startedAt !== 'number'
  ) {
    return undefined;
  }
  return {
    id: body.id,
    command: body.command,
    status: body.status,
    startedAt: body.startedAt,
    /*
     * **`null` 要留住，不能塞成 `undefined`**：被信号杀掉的进程线上就是 `null`，
     * 而派生层正是靠"是不是 number"来决定摆不摆退出码那一格。在这里就抹平，
     * 等于把一个线上真实存在的档次在入口处删掉。
     */
    ...(typeof body.exitCode === 'number' || body.exitCode === null
      ? { exitCode: body.exitCode }
      : {}),
    ...(typeof body.reason === 'string' ? { reason: body.reason } : {}),
  };
}

export async function listBackgroundProcesses(
  bridge: HostBridge,
  sessionId: string,
): Promise<readonly BackgroundProcessSnapshot[]> {
  const reply = await bridge.call('session.background.list', { sessionId });
  const body =
    typeof reply === 'object' && reply !== null ? (reply as { processes?: unknown }) : {};
  return asRows(body.processes).flatMap((row) => {
    const snapshot = asSnapshot(row);
    return snapshot === undefined ? [] : [snapshot];
  });
}

/**
 * 停掉一条。**回执刻意不往上传**：调用方紧接着就要重新拉一次清单（那才是此刻的事实），
 * 拿回执去就地改一行，会让屏幕上那一行与宿主手里那份短暂地各说各话。
 *
 * 失败原样抛出去，由界面摆那句三段式的话——这一层说不出「下一步该做什么」，
 * 它不知道自己被谁调用、屏幕上此刻有什么。
 */
export async function stopBackgroundProcess(
  bridge: HostBridge,
  sessionId: string,
  processId: string,
): Promise<void> {
  await bridge.call('session.background.kill', { sessionId, processId });
}

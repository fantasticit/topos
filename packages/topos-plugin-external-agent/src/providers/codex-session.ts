import type { ProviderTurn } from '../ports.js';
import type { JsonRpc } from './json-rpc.js';
import { record } from './shared.js';

/** 恢复失败发生在 turn/start 前；只在同一连接重建一次，不重放已发送业务。 */
export async function prepareCodexSession(
  rpc: JsonRpc,
  turn: ProviderTurn,
  params: Record<string, unknown>,
) {
  if (!turn.sessionId) {
    return { response: await rpc.request('thread/start', params), continuity: 'fresh' as const };
  }
  try {
    const response = await rpc.request('thread/resume', { ...params, threadId: turn.sessionId });
    if (record(response.thread).id !== turn.sessionId) {
      throw new Error('原生会话标识不匹配。');
    }
    return { response, continuity: 'resumed' as const };
  } catch (error) {
    if (turn.purpose || turn.signal.aborted || turn.canRebuildContext !== true) {
      throw error;
    }
    await turn.emit({
      kind: 'observation',
      data: {
        type: 'continuity-fallback',
        reason: error instanceof Error ? error.message : '原生会话恢复失败。',
      },
    });
    return { response: await rpc.request('thread/start', params), continuity: 'fresh' as const };
  }
}

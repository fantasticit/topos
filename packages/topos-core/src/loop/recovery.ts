import { deriveMessages } from '../session/derive.js';
import type { SessionLog } from '../session/log.js';
import type { ToolCallRecord } from '../session/types.js';

const UNKNOWN_RESULT =
  '上一次运行在记录工具结果前结束，无法确认这次调用是否执行成功。' +
  '请先检查当前状态；可能产生外部影响的操作不要自动重试。';

/**
 * 为上一次异常退出留下的未闭合工具事务补记真实的「结果未知」。
 *
 * 这一步必须写日志，不能只在模型请求里临时补一条 tool 消息：后者会破坏
 * 「模型可见即已记录」，并让下一次重放再次得到不完整历史。结果只能写未知，
 * 不能写未执行——进程可能在外部效果发生后、结果落盘前退出。
 */
export async function recoverUnsettledToolCalls(log: SessionLog): Promise<void> {
  const history = deriveMessages(log.sessionId, await log.records());
  const pending = new Map<string, ToolCallRecord>();
  for (const message of history.messages) {
    for (const block of message.content) {
      if (block.kind === 'tool_use') {
        pending.set(block.callId, {
          callId: block.callId,
          name: block.name,
          ...(block.input === undefined ? {} : { input: block.input }),
        });
      } else if (block.kind === 'tool_result') {
        pending.delete(block.callId);
      }
    }
  }
  if (pending.size === 0) {
    return;
  }
  await log.append(
    [...pending.values()].map((call) => ({
      type: 'tool.result' as const,
      callId: call.callId,
      name: call.name,
      output: UNKNOWN_RESULT,
      isError: true,
    })),
  );
}

/**
 * 按步重建工具表（`openspec/changes/topos-deferred-capabilities`）。
 *
 * 规则只有一条：**某一步发出的工具表 = 该步 `assistant.message` 之前最近的一条 `run.tools`**。
 * 成立的前提：核心循环在一个会话日志里串行写入，一次运行的首条 `run.tools` 先于它的第一条
 * `assistant.message`；延迟加载展开后的那条落在展开调用的 `tool.result` 之后、下一步的
 * `assistant.message` 之前（`loop/tool-advertising.ts`）。
 *
 * 纯函数、零运行时依赖：与本目录其余折叠器一样，桌面端在 webview 里也引得动。
 */
import type { RunToolDefinition, SessionEvent } from '../session/types.js';
import type { StoredRecord } from '../store/types.js';

/** `seq` 处那一步发出的工具表；之前没有任何 `run.tools` 时为 `undefined`。 */
export function toolTableAt(
  records: readonly StoredRecord<SessionEvent>[],
  seq: number,
): readonly RunToolDefinition[] | undefined {
  let table: readonly RunToolDefinition[] | undefined;
  for (const record of records) {
    if (record.seq >= seq) {
      break;
    }
    if (record.value.type === 'run.tools') {
      table = record.value.tools;
    }
  }
  return table;
}

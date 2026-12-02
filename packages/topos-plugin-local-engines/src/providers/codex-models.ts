/**
 * **Codex `model/list` 翻页读取**：一次性检查进程（`engine/engine-models.ts`）与常驻宿主
 * （`codex-host.ts`）共用。
 *
 * 字段出处：`v2/ModelListParams.json` 的 `cursor`:4；`v2/ModelListResponse.json` 必填 `data`
 * （:238/:249）、`nextCursor`:244。录制 `codex-catalog-1796131557528.jsonl:11` 实测 `nextCursor=null`。
 */
import { record } from './shared.js';

/** 翻页上限：防一个不收敛的游标把列表拖成死循环。 */
const MAX_PAGES = 20;

export type CodexRequest = (
  method: string,
  params: Record<string, unknown>,
) => Promise<Record<string, unknown>>;

/** 读全部页，交回原样的模型条目（未过滤、未去重）。 */
export async function readCodexModels(
  request: CodexRequest,
): Promise<readonly Record<string, unknown>[]> {
  const items: Record<string, unknown>[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const response = await request('model/list', cursor === undefined ? {} : { cursor });
    items.push(...(Array.isArray(response.data) ? response.data.map(record) : []));
    const next =
      typeof response.nextCursor === 'string' && response.nextCursor.trim() !== ''
        ? response.nextCursor
        : undefined;
    // 重复游标即停：实测 `nextCursor` 为 null 时结束，旧版本回同一游标时也不能无限翻。
    if (next === undefined || next === cursor) {
      break;
    }
    cursor = next;
  }
  return items;
}

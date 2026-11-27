export interface HistoryMessage {
  key: string;
  role: 'user' | 'assistant';
  text: string;
}
export interface HistoryEvidence {
  key: string;
  text: string;
}
export interface NormalizedHistory {
  messages: HistoryMessage[];
  evidence: HistoryEvidence[];
  losses: string[];
}
export const HISTORY_SOURCES = [
  { id: 'claude', label: 'Claude Code', format: 'JSONL', availability: 'available' },
  { id: 'codex', label: 'Codex', format: 'JSONL', availability: 'available' },
  { id: 'pi', label: 'Pi', format: 'JSONL v3', availability: 'available' },
  { id: 'cursor', label: 'Cursor CLI', format: 'JSONL', availability: 'available' },
  { id: 'qwen', label: 'Qwen Code', format: 'JSONL', availability: 'available' },
  { id: 'gemini', label: 'Gemini CLI', format: 'JSON 快照', availability: 'available' },
  {
    id: 'opencode',
    label: 'OpenCode',
    format: 'JSON / SQLite',
    availability: 'unsupported-format',
  },
  { id: 'kimi', label: 'Kimi', format: 'JSON / JSONL', availability: 'unsupported-format' },
  {
    id: 'deepseek',
    label: 'DeepSeek Harness',
    format: 'JSONL / Zstandard',
    availability: 'unsupported-format',
  },
  { id: 'factory', label: 'Factory', format: 'JSONL', availability: 'unconfirmed' },
  { id: 'workbuddy', label: 'WorkBuddy', format: 'JSONL', availability: 'unconfirmed' },
] as const;
export function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function textOf(content: unknown, result: NormalizedHistory, key: string): string {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  return content
    .map((raw, index) => {
      const block = object(raw);
      if (typeof block.text === 'string') {
        return block.text;
      }
      const text = JSON.stringify(block);
      if (text.length > 64 * 1024) {
        throw new Error('历史证据超过单条上限，请缩小导入范围。');
      }
      result.evidence.push({ key: `${key}:e:${index}`, text });
      return '';
    })
    .filter(Boolean)
    .join('\n');
}
function branch(
  records: Record<string, unknown>[],
  idKey: string,
  parentKey: string,
): Record<string, unknown>[] {
  const indexed = new Map(
    records
      .filter((row) => typeof row[idKey] === 'string')
      .map((row) => [row[idKey] as string, row]),
  );
  let cursor = records
    .filter((row) => typeof row[idKey] === 'string' && row.type !== 'session')
    .at(-1);
  const result = [];
  const seen = new Set<string>();
  while (cursor) {
    const id = cursor[idKey] as string;
    if (seen.has(id)) {
      throw new Error('历史分支出现循环，无法确定当前对话。');
    }
    seen.add(id);
    result.push(cursor);
    const parent = cursor[parentKey];
    if (typeof parent !== 'string' || !parent) {
      break;
    }
    cursor = indexed.get(parent);
    if (!cursor) {
      throw new Error('历史分支缺少祖先记录，无法完整导入。');
    }
  }
  return result.reverse();
}
function sourceRows(source: string, rows: Record<string, unknown>[]) {
  if (source === 'pi') {
    if (!rows.some((row) => row.type === 'session' && row.version === 3)) {
      throw new Error('仅支持已确认的第三版会话格式。');
    }
    return branch(rows, 'id', 'parentId');
  }
  if (source === 'qwen') {
    const merged = new Map<string, Record<string, unknown>>();
    for (const row of rows.filter(
      (row) => row.isSidechain !== true && ['user', 'assistant'].includes(String(row.type)),
    )) {
      const id = String(row.uuid);
      const before = merged.get(id);
      const parts = object(row.message).parts;
      const old = object(before?.message).parts;
      merged.set(id, {
        ...row,
        message: {
          parts: [...(Array.isArray(old) ? old : []), ...(Array.isArray(parts) ? parts : [])],
        },
      });
    }
    return branch([...merged.values()], 'uuid', 'parentUuid');
  }
  if (source === 'gemini') {
    if (rows.length !== 1 || !Array.isArray(rows[0]?.messages)) {
      throw new Error('当前仅支持完整 JSON 快照，增量补丁格式暂不支持。');
    }
    return (rows[0]!.messages as unknown[]).map(object);
  }
  return rows;
}
function messageOf(source: string, row: Record<string, unknown>): Record<string, unknown> {
  if (source === 'codex') {
    return row.type === 'response_item' ? object(row.payload) : {};
  }
  if (source === 'qwen') {
    return { role: row.type, content: object(row.message).parts };
  }
  if (source === 'gemini') {
    return { role: row.type === 'gemini' ? 'assistant' : row.type, content: row.content };
  }
  return object(row.message);
}
/** 输出只有对话与只读证据；绝不恢复来源权限、工具请求或系统提示。 */
export function normalizeHistory(source: string, raw: unknown[]): NormalizedHistory {
  if (
    !HISTORY_SOURCES.some((entry) => entry.id === source && entry.availability === 'available') ||
    raw.length > 10_000
  ) {
    throw new Error('该来源格式尚未适配或历史超过上限。');
  }
  const result: NormalizedHistory = {
    messages: [],
    evidence: [],
    losses: ['未迁入执行状态、授权和原生续做信息', '附件未迁入，请在新任务中重新选择'],
  };
  const rows = raw.map(object);
  if (source === 'codex' && rows.some((row) => object(row.payload).history_base !== undefined)) {
    throw new Error('此历史引用外部祖先，当前不能完整导入。');
  }
  sourceRows(source, rows).forEach((row, index) => {
    const message = messageOf(source, row);
    const key = `${String(row.uuid ?? row.id ?? 'row')}:${index}`;
    if (message.role !== 'user' && message.role !== 'assistant') {
      if (Object.keys(message).length) {
        const text = JSON.stringify(message);
        if (text.length > 64 * 1024) {
          throw new Error('历史证据超过单条上限。');
        }
        result.evidence.push({ key, text });
      }
      return;
    }
    let text = textOf(message.content, result, key);
    if (source === 'cursor' && message.role === 'user') {
      text = /<user_query>([\s\S]*?)<\/user_query>/u.exec(text)?.[1] ?? text;
    }
    if (text) {
      result.messages.push({ key, role: message.role, text });
    }
  });
  if (!result.messages.length) {
    throw new Error('来源没有可读取的对话，未创建空任务。');
  }
  return result;
}

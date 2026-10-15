import type { Tool, ToolErrorCode, ToolInputSchema, ToolResult } from '@topos/core';
import { fieldOf, stringField, toolFailure } from '@topos/core/extension';

import { memoryIdentityOf } from './identity.js';
import type { MemoryProposalRepository, MemoryProposalSource } from './proposals.js';
import { memoryLineOf } from './record-line.js';
import { DEFAULT_MEMORY_SEARCH_LIMIT, searchMemory } from './search.js';
import {
  MEMORY_RECALL_POLICIES,
  MEMORY_SCOPES,
  PERSISTENT_MEMORY_SCOPES,
  MemoryError,
  type MemoryRecallPolicy,
  type MemoryRecord,
  type MemoryRecordProblem,
  type MemoryRepository,
  type MemoryScope,
} from './types.js';

export const MEMORY_TOOL_NAMES = [
  'memory_write',
  'memory_search',
  'memory_update',
  'memory_remove',
] as const;
export const MEMORY_TOOL_PROPOSAL_VERSION = 'memory-tool/1';

export interface MemoryRepositoryToolsOptions {
  readonly repository: MemoryRepository;
  readonly proposals?: MemoryProposalRepository | undefined;
  readonly proposalSource?: (() => Promise<MemoryProposalSource>) | undefined;
}

const SCOPE_LIST = MEMORY_SCOPES.join(' / ');
const RECALL_LIST = MEMORY_RECALL_POLICIES.join(' / ');
/** 四个作用域各管什么，与 `MEMORY_SCOPES` 的顺序一致；只写现状，不写理由。 */
const SCOPE_MEANINGS =
  '作用域：user（跨工作区）/ workspace（本工作区，缺省）/ session（仅本会话）/ run（仅本次运行）。';
const REASON_RULE = '目标是用户维护的记录时必填，调用变为提交待审核候选；自己写入的记录不需要。';

const WRITE_SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    text: { type: 'string', description: '要长期保存的完整陈述。' },
    scope: { type: 'string', description: SCOPE_MEANINGS },
    recall: { type: 'string', description: `召回策略：${RECALL_LIST}。缺省 relevant。` },
    tags: { type: 'string', description: '标签，使用逗号分隔。' },
  },
  required: ['text'],
};

const SEARCH_SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    text: { type: 'string', description: '检索文本。' },
    scope: { type: 'string', description: `可选，只搜一个作用域。${SCOPE_MEANINGS}` },
    limit: {
      type: 'number',
      description: `最多返回几条，缺省 ${String(DEFAULT_MEMORY_SEARCH_LIMIT)}。`,
    },
  },
  required: ['text'],
};

const UPDATE_SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', description: '记忆标识。' },
    expectedRevision: { type: 'number', description: '上次读取到的修订号。' },
    text: { type: 'string', description: '新的完整正文。' },
    recall: { type: 'string', description: `新的召回策略：${RECALL_LIST}。` },
    tags: { type: 'string', description: '新的标签，使用逗号分隔。' },
    reason: { type: 'string', description: `建议更正的依据。${REASON_RULE}` },
  },
  required: ['id', 'expectedRevision'],
};

const REMOVE_SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', description: '记忆标识。' },
    expectedRevision: { type: 'number', description: '上次读取到的修订号。' },
    reason: { type: 'string', description: `建议删除的依据。${REASON_RULE}` },
  },
  required: ['id', 'expectedRevision'],
};

const ERROR_TO_TOOL: Readonly<Record<string, ToolErrorCode>> = {
  'invalid-input': 'invalid-input',
  'scope-forbidden': 'invalid-input',
  'revision-conflict': 'invalid-input',
  'corrupt-record': 'read-failed',
  'unsupported-version': 'read-failed',
  'write-conflict': 'write-failed',
};

function failure(error: unknown, fallback: ToolErrorCode): ToolResult {
  if (error instanceof MemoryError) {
    return toolFailure(ERROR_TO_TOOL[error.code] ?? fallback, error.message);
  }
  return toolFailure(
    fallback,
    `记忆访问失败：${error instanceof Error ? error.message : String(error)}`,
  );
}

function scopeOf(input: unknown): MemoryScope | undefined | null {
  const value = stringField(input, 'scope');
  if (value === undefined) {
    return undefined;
  }
  return MEMORY_SCOPES.includes(value as MemoryScope) ? (value as MemoryScope) : null;
}

function recallOf(input: unknown): MemoryRecallPolicy | undefined | null {
  const value = stringField(input, 'recall');
  if (value === undefined) {
    return undefined;
  }
  return MEMORY_RECALL_POLICIES.includes(value as MemoryRecallPolicy)
    ? (value as MemoryRecallPolicy)
    : null;
}

function tagsOf(input: unknown): readonly string[] | undefined {
  const value = fieldOf(input, 'tags');
  if (value === undefined || value === null) {
    return undefined;
  }
  return String(value)
    .split(/[,，、]/u)
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
}

function revisionOf(input: unknown): number | undefined {
  const value = fieldOf(input, 'expectedRevision');
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

async function findById(
  repository: MemoryRepository,
  id: string,
): Promise<MemoryRecord | undefined> {
  const matches = (
    repository.get === undefined
      ? await Promise.all(
          MEMORY_SCOPES.map(async (scope) =>
            (await repository.list(scope)).find((item) => item.id === id),
          ),
        )
      : await Promise.all(MEMORY_SCOPES.map((scope) => repository.get?.(scope, id)))
  ).filter((record): record is MemoryRecord => record !== undefined && record !== null);
  if (matches.length > 1) {
    throw new MemoryError(
      'invalid-input',
      `标识 ${id} 同时存在于多个作用域；请先处理重复标识，系统不会猜测修改目标。`,
    );
  }
  return matches[0];
}

async function searchableRecords(
  repository: MemoryRepository,
  scopes: readonly MemoryScope[],
): Promise<{
  readonly records: readonly MemoryRecord[];
  readonly problems: readonly MemoryRecordProblem[];
}> {
  const scans = await Promise.all(
    scopes.map(async (scope) =>
      repository.scan === undefined
        ? { records: await repository.list(scope), problems: [] }
        : repository.scan(scope),
    ),
  );
  return {
    records: scans.flatMap((scan) => scan.records),
    problems: scans.flatMap((scan) => scan.problems),
  };
}

function problemNotice(problems: readonly MemoryRecordProblem[]): string {
  if (problems.length === 0) {
    return '';
  }
  return `\n\n部分记忆无法读取，其余结果仍可使用：\n${problems
    .map((problem) => `- ${problem.key}：${problem.message}`)
    .join('\n')}`;
}

function writeTool(options: MemoryRepositoryToolsOptions): Tool {
  return {
    name: 'memory_write',
    description: '显式写入一条记忆。缺省保存在当前工作区，并仅在与本轮意图相关时自动召回。',
    inputSchema: WRITE_SCHEMA,
    async execute(input): Promise<ToolResult> {
      const text = stringField(input, 'text');
      const scope = scopeOf(input);
      const recall = recallOf(input);
      if (text === undefined || text.trim() === '') {
        return toolFailure('invalid-input', 'text 必须是非空字符串。');
      }
      if (scope === null) {
        return toolFailure('invalid-input', `scope 只能是 ${SCOPE_LIST}。`);
      }
      if (recall === null) {
        return toolFailure('invalid-input', `recall 只能是 ${RECALL_LIST}。`);
      }
      try {
        const record = await options.repository.create({
          scope: scope ?? 'workspace',
          recall: recall ?? 'relevant',
          text,
          tags: tagsOf(input) ?? [],
          source: 'model',
        });
        return {
          ok: true,
          output: `已写入 [${record.id}@${record.revision}]（${record.scope}/${record.recall}）：${record.text}`,
        };
      } catch (error) {
        return failure(error, 'write-failed');
      }
    },
  };
}

function searchTool(options: MemoryRepositoryToolsOptions): Tool {
  return {
    name: 'memory_search',
    description: '按正文和标签检索当前可见的活动记忆，并返回稳定标识与修订号。',
    inputSchema: SEARCH_SCHEMA,
    async execute(input): Promise<ToolResult> {
      const text = stringField(input, 'text');
      const scope = scopeOf(input);
      const rawLimit = fieldOf(input, 'limit');
      if (text === undefined) {
        return toolFailure('invalid-input', 'text 必须是字符串。');
      }
      if (scope === null) {
        return toolFailure('invalid-input', `scope 只能是 ${SCOPE_LIST}。`);
      }
      if (rawLimit !== undefined && (typeof rawLimit !== 'number' || !Number.isFinite(rawLimit))) {
        return toolFailure('invalid-input', 'limit 必须是有限数字。');
      }
      try {
        const scopes = scope === undefined ? MEMORY_SCOPES : [scope];
        const { records, problems } = await searchableRecords(options.repository, scopes);
        const byId = new Map(records.map((record) => [memoryIdentityOf(record), record]));
        const result = searchMemory(records, {
          text,
          limit: rawLimit as number | undefined,
        });
        if (result.hits.length === 0) {
          return { ok: true, output: `没有匹配的记忆。${problemNotice(problems)}` };
        }
        const more = result.truncated ? '\n还有更多匹配，可调大 limit。' : '';
        return {
          ok: true,
          output: `${result.hits
            .map((hit) => memoryLineOf(byId.get(memoryIdentityOf(hit.record)) as MemoryRecord))
            .join('\n')}${more}${problemNotice(problems)}`,
        };
      } catch (error) {
        return failure(error, 'read-failed');
      }
    },
  };
}

async function proposeUserOwned(
  options: MemoryRepositoryToolsOptions,
  record: MemoryRecord,
  expectedRevision: number,
  operation: 'update' | 'remove',
  input: unknown,
): Promise<ToolResult> {
  if (record.revision !== expectedRevision) {
    return toolFailure(
      'invalid-input',
      `记忆 [${record.id}] 当前修订为 ${String(record.revision)}，不是请求中的 ${String(expectedRevision)}。请重新检索后再提交候选。`,
    );
  }
  if (!PERSISTENT_MEMORY_SCOPES.includes(record.scope as 'user' | 'workspace')) {
    return toolFailure('invalid-input', '会话级或运行级的用户记录不能生成长期记忆候选。');
  }
  const reason = stringField(input, 'reason');
  if (reason === undefined || reason.trim() === '') {
    return toolFailure('invalid-input', '用户维护的记录不能直接改动；请在 reason 中说明候选依据。');
  }
  if (options.proposals === undefined || options.proposalSource === undefined) {
    return toolFailure(
      'write-failed',
      '当前环境不支持提交记忆修改建议，该记录未改变。请告知用户自行修改。',
    );
  }
  const proposal = await options.proposals.create({
    operation,
    target: {
      id: record.id,
      scope: record.scope as 'user' | 'workspace',
      expectedRevision,
    },
    ...(operation === 'remove'
      ? {}
      : {
          suggested: {
            ...(stringField(input, 'text') === undefined
              ? {}
              : { text: stringField(input, 'text') }),
            ...(recallOf(input) === undefined ? {} : { recall: recallOf(input) ?? undefined }),
            ...(fieldOf(input, 'tags') === undefined ? {} : { tags: tagsOf(input) ?? [] }),
          },
        }),
    reason,
    source: await options.proposalSource(),
  });
  return {
    ok: true,
    output: `已提交待审核候选 [${proposal.id}]；正式记忆 [${record.id}@${record.revision}] 未改变。`,
  };
}

function updateTool(options: MemoryRepositoryToolsOptions): Tool {
  return {
    name: 'memory_update',
    description: '按修订号原位更新自己写入的记忆；用户维护的记录只能提交候选更正。',
    inputSchema: UPDATE_SCHEMA,
    async execute(input): Promise<ToolResult> {
      const id = stringField(input, 'id');
      const expectedRevision = revisionOf(input);
      const recall = recallOf(input);
      const text = stringField(input, 'text');
      if (id === undefined || expectedRevision === undefined) {
        return toolFailure('invalid-input', 'id 与正整数 expectedRevision 都是必填项。');
      }
      if (recall === null) {
        return toolFailure('invalid-input', `recall 只能是 ${RECALL_LIST}。`);
      }
      try {
        const current = await findById(options.repository, id);
        if (current === undefined) {
          return toolFailure('invalid-input', `没有标识为 ${id} 的活动记忆。`);
        }
        if (current.source !== 'model') {
          return await proposeUserOwned(options, current, expectedRevision, 'update', input);
        }
        const updated = await options.repository.update(current.scope, id, {
          expectedRevision,
          ...(text === undefined ? {} : { text }),
          ...(recall === undefined ? {} : { recall }),
          ...(fieldOf(input, 'tags') === undefined ? {} : { tags: tagsOf(input) ?? [] }),
        });
        return updated === null
          ? toolFailure('write-failed', `[${id}] 在更新前已不存在。`)
          : {
              ok: true,
              output: `已更新 [${updated.id}@${updated.revision}]（${updated.scope}/${updated.recall}）：${updated.text}`,
            };
      } catch (error) {
        return failure(error, 'write-failed');
      }
    },
  };
}

function removeTool(options: MemoryRepositoryToolsOptions): Tool {
  return {
    name: 'memory_remove',
    description: '按修订号删除自己写入的活动记忆；用户维护的记录只能提交候选删除。',
    inputSchema: REMOVE_SCHEMA,
    async execute(input): Promise<ToolResult> {
      const id = stringField(input, 'id');
      const expectedRevision = revisionOf(input);
      if (id === undefined || expectedRevision === undefined) {
        return toolFailure('invalid-input', 'id 与正整数 expectedRevision 都是必填项。');
      }
      try {
        const current = await findById(options.repository, id);
        if (current === undefined) {
          return toolFailure('invalid-input', `没有标识为 ${id} 的活动记忆。`);
        }
        if (current.source !== 'model') {
          return await proposeUserOwned(options, current, expectedRevision, 'remove', input);
        }
        const removed = await options.repository.remove(current.scope, id, expectedRevision);
        return removed
          ? { ok: true, output: `已删除 [${id}@${expectedRevision}]（${current.scope}）。` }
          : toolFailure('write-failed', `[${id}] 在删除前已不存在。`);
      } catch (error) {
        return failure(error, 'write-failed');
      }
    },
  };
}

export function createMemoryRepositoryTools(
  options: MemoryRepositoryToolsOptions,
): readonly Tool[] {
  return [writeTool(options), searchTool(options), updateTool(options), removeTool(options)];
}

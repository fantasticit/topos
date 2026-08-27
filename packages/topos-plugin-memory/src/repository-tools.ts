import type { Tool, ToolErrorCode, ToolInputSchema, ToolResult } from '@topos/core';
import { fieldOf, stringField, toolFailure } from '@topos/core/extension';

import { memoryIdentityOf } from './identity.js';
import type { MemoryProposalRepository, MemoryProposalSource } from './proposals.js';
import { searchMemory } from './search.js';
import {
  MEMORY_RECALL_POLICIES,
  MEMORY_SCOPES,
  PERSISTENT_MEMORY_SCOPES,
  MemoryError,
  type MemoryRecallPolicy,
  type MemoryRecord,
  type MemoryRecordV2,
  type MemoryRepository,
  type MemoryScope,
} from './types.js';

export const MEMORY_V2_TOOL_NAMES = [
  'memory_write',
  'memory_search',
  'memory_update',
  'memory_remove',
] as const;
export const MEMORY_TOOL_PROPOSAL_VERSION = 'memory-tool-v1';

export interface MemoryRepositoryToolsOptions {
  readonly repository: MemoryRepository;
  readonly proposals?: MemoryProposalRepository | undefined;
  readonly proposalSource?: (() => Promise<MemoryProposalSource>) | undefined;
}

const SCOPE_LIST = MEMORY_SCOPES.join(' / ');
const RECALL_LIST = MEMORY_RECALL_POLICIES.join(' / ');

const WRITE_SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    text: { type: 'string', description: '要长期保存的完整陈述。' },
    scope: { type: 'string', description: `作用域：${SCOPE_LIST}。缺省 workspace。` },
    recall: { type: 'string', description: `召回策略：${RECALL_LIST}。缺省 relevant。` },
    tags: { type: 'string', description: '标签，使用逗号分隔。' },
  },
  required: ['text'],
};

const SEARCH_SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    text: { type: 'string', description: '检索文本。' },
    scope: { type: 'string', description: `可选作用域：${SCOPE_LIST}。` },
    limit: { type: 'number', description: '最多返回的记录数。' },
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
    reason: { type: 'string', description: '修改用户维护记录时，说明建议更正的依据。' },
  },
  required: ['id', 'expectedRevision'],
};

const REMOVE_SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', description: '记忆标识。' },
    expectedRevision: { type: 'number', description: '上次读取到的修订号。' },
    reason: { type: 'string', description: '删除用户维护记录时，说明建议删除的依据。' },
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
): Promise<MemoryRecordV2 | undefined> {
  const matches: MemoryRecordV2[] = [];
  for (const scope of MEMORY_SCOPES) {
    const record = (await repository.list(scope)).find((item) => item.id === id);
    if (record !== undefined) {
      matches.push(record);
    }
  }
  if (matches.length > 1) {
    throw new MemoryError(
      'invalid-input',
      `标识 ${id} 同时存在于多个作用域；请先处理重复标识，系统不会猜测修改目标。`,
    );
  }
  return matches[0];
}

function searchable(record: MemoryRecordV2): MemoryRecord {
  return {
    id: record.id,
    scope: record.scope,
    text: record.text,
    tags: record.tags,
    source: record.source === 'organizer' ? undefined : record.source,
    at: record.updatedAt,
  };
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
        const records = (
          await Promise.all(scopes.map((one) => options.repository.list(one)))
        ).flat();
        const byId = new Map(records.map((record) => [memoryIdentityOf(record), record]));
        const result = searchMemory(records.map(searchable), {
          text,
          limit: rawLimit as number | undefined,
        });
        if (result.hits.length === 0) {
          return { ok: true, output: '没有匹配的记忆。' };
        }
        return {
          ok: true,
          output: result.hits
            .map((hit) => {
              const record = byId.get(memoryIdentityOf(hit.record)) as MemoryRecordV2;
              return `- [${record.id}@${record.revision}] (${record.scope}/${record.recall}) ${record.text}`;
            })
            .join('\n'),
        };
      } catch (error) {
        return failure(error, 'read-failed');
      }
    },
  };
}

async function proposeUserOwned(
  options: MemoryRepositoryToolsOptions,
  record: MemoryRecordV2,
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
    return toolFailure('write-failed', '当前宿主没有装配记忆候选箱，正式记忆未改变。');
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

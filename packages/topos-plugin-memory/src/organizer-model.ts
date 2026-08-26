import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  MEMORY_PROPOSAL_OPERATIONS,
  type MemoryProposalInput,
  type MemoryProposalSuggestion,
  type MemoryProposalTarget,
} from './proposals.js';
import type { MemoryOrganizer, MemoryOrganizerInput } from './organizer.js';
import { MEMORY_RECALL_POLICIES, PERSISTENT_MEMORY_SCOPES } from './types.js';

export interface MemoryOrganizerModelOptions {
  readonly complete: (prompt: string, signal?: AbortSignal) => Promise<string>;
  /** 由组合根通过自己的文件系统接缝或宿主端口读取版本化资产。 */
  readonly instructions: string;
}

export const MEMORY_ORGANIZER_ASSETS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'assets',
);
export const MEMORY_ORGANIZER_PROMPT_FILE = path.join(
  MEMORY_ORGANIZER_ASSETS_DIR,
  'memory-organizer-v1.md',
);

function promptOf(instructions: string, input: MemoryOrganizerInput): string {
  return [
    instructions,
    `提示词版本：${input.source.promptVersion}`,
    `本轮用户正文：\n${input.userText}`,
    `本轮最终助手正文：\n${input.assistantText}`,
    `相关现有记忆：\n${JSON.stringify(input.relatedMemories)}`,
  ].join('\n\n');
}

function objectOf(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`${label} 必须是 JSON 对象。`);
  }
  return value as Record<string, unknown>;
}

function targetOf(value: unknown): MemoryProposalTarget | undefined {
  if (value === undefined) {
    return undefined;
  }
  const body = objectOf(value, 'target');
  if (
    typeof body.id !== 'string' ||
    !PERSISTENT_MEMORY_SCOPES.includes(body.scope as (typeof PERSISTENT_MEMORY_SCOPES)[number]) ||
    !Number.isInteger(body.expectedRevision) ||
    Number(body.expectedRevision) < 1
  ) {
    throw new TypeError('target 缺少有效的 id、scope 或 expectedRevision。');
  }
  return {
    id: body.id,
    scope: body.scope as MemoryProposalTarget['scope'],
    expectedRevision: Number(body.expectedRevision),
  };
}

function stringList(value: unknown): readonly string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new TypeError('suggested.tags 必须是字符串数组。');
  }
  return value as string[];
}

function suggestionOf(value: unknown): MemoryProposalSuggestion | undefined {
  if (value === undefined) {
    return undefined;
  }
  const body = objectOf(value, 'suggested');
  if (body.scope !== undefined && !PERSISTENT_MEMORY_SCOPES.includes(body.scope as never)) {
    throw new TypeError('suggested.scope 无效。');
  }
  if (body.recall !== undefined && !MEMORY_RECALL_POLICIES.includes(body.recall as never)) {
    throw new TypeError('suggested.recall 无效。');
  }
  if (body.text !== undefined && typeof body.text !== 'string') {
    throw new TypeError('suggested.text 必须是字符串。');
  }
  return {
    ...(body.scope === undefined ? {} : { scope: body.scope as MemoryProposalSuggestion['scope'] }),
    ...(body.recall === undefined
      ? {}
      : { recall: body.recall as MemoryProposalSuggestion['recall'] }),
    ...(body.text === undefined ? {} : { text: body.text }),
    ...(body.tags === undefined ? {} : { tags: stringList(body.tags) }),
  };
}

function proposalOf(value: unknown, input: MemoryOrganizerInput): MemoryProposalInput {
  const body = objectOf(value, '候选');
  if (!MEMORY_PROPOSAL_OPERATIONS.includes(body.operation as never)) {
    throw new TypeError('候选 operation 无效。');
  }
  if (typeof body.reason !== 'string' || body.reason.trim() === '') {
    throw new TypeError('候选 reason 必须是非空字符串。');
  }
  const operation = body.operation as MemoryProposalInput['operation'];
  const target = targetOf(body.target);
  const suggested = suggestionOf(body.suggested);
  if (
    operation === 'add' &&
    (suggested?.scope === undefined || suggested.text === undefined || suggested.text.trim() === '')
  ) {
    throw new TypeError('新增候选缺少作用域或正文。');
  }
  if (operation !== 'add' && target === undefined) {
    throw new TypeError('更新或删除候选缺少目标。');
  }
  return {
    operation,
    ...(target === undefined ? {} : { target }),
    ...(suggested === undefined ? {} : { suggested }),
    reason: body.reason,
    source: input.source,
  };
}

export function createMemoryOrganizer(options: MemoryOrganizerModelOptions): MemoryOrganizer {
  return {
    async organize(input, signal): Promise<readonly MemoryProposalInput[]> {
      const raw = await options.complete(promptOf(options.instructions.trim(), input), signal);
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch (cause) {
        throw new TypeError('记忆整理模型没有返回合法 JSON。', { cause });
      }
      if (!Array.isArray(parsed)) {
        throw new TypeError('记忆整理模型必须返回 JSON 数组。');
      }
      return parsed.map((item) => proposalOf(item, input));
    },
  };
}

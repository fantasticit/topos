import type { DocKey } from '@topos/core';

import type { MemoryProposal, MemoryProposalInput, MemoryProposalSource } from './proposals.js';
import { MAX_MEMORY_ID_BYTES, assertMemoryId } from './storage-key.js';
import {
  MEMORY_RECALL_POLICIES,
  MEMORY_SCOPES,
  PERSISTENT_MEMORY_SCOPES,
  MemoryError,
} from './types.js';

export const MEMORY_PROPOSAL_OPERATIONS = ['add', 'update', 'remove'] as const;
export const MEMORY_PROPOSAL_STATUSES = ['pending', 'accepted', 'rejected', 'stale'] as const;
const ACCEPTED_RECORD_PREFIX_BYTES = new TextEncoder().encode('proposal-').length;
export const MAX_MEMORY_PROPOSAL_ID_BYTES = MAX_MEMORY_ID_BYTES - ACCEPTED_RECORD_PREFIX_BYTES;

export function assertProposalId(id: string): void {
  assertMemoryId(id, ACCEPTED_RECORD_PREFIX_BYTES);
}

export function invalidProposal(message: string): MemoryError {
  return new MemoryError('invalid-input', message);
}

function parseJson(raw: string, key: DocKey): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (cause) {
    throw new MemoryError('corrupt-record', `记忆候选 ${key} 不是合法 JSON。`, { cause });
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new MemoryError('corrupt-record', `记忆候选 ${key} 不是 JSON 对象。`);
  }
  return value as Record<string, unknown>;
}

function assertSchemaVersion(stored: Record<string, unknown>, key: DocKey): void {
  const version = stored.schemaVersion ?? 1;
  if (!Number.isInteger(version) || (version as number) < 1) {
    throw new MemoryError('corrupt-record', `记忆候选 ${key} 的 schemaVersion 无效。`);
  }
  if ((version as number) > 1) {
    throw new MemoryError(
      'unsupported-version',
      `记忆候选 ${key} 要求读取版本 ${String(version)}；请升级 Topos。`,
    );
  }
}

function sourceIsValid(source: unknown): source is MemoryProposalSource {
  if (typeof source !== 'object' || source === null) {
    return false;
  }
  const value = source as Partial<MemoryProposalSource>;
  return (
    typeof value.sessionId === 'string' &&
    value.sessionId.trim() !== '' &&
    typeof value.runId === 'string' &&
    value.runId.trim() !== '' &&
    typeof value.promptVersion === 'string' &&
    value.promptVersion.trim() !== '' &&
    Number.isInteger(value.fromSeq) &&
    Number.isInteger(value.toSeq) &&
    (value.fromSeq ?? 0) >= 1 &&
    (value.toSeq ?? 0) >= (value.fromSeq ?? 0)
  );
}

function envelopeIsValid(proposal: MemoryProposal): boolean {
  return (
    typeof proposal.id === 'string' &&
    MEMORY_PROPOSAL_OPERATIONS.includes(proposal.operation) &&
    MEMORY_PROPOSAL_STATUSES.includes(proposal.status) &&
    typeof proposal.reason === 'string' &&
    Number.isFinite(proposal.createdAt) &&
    Number.isFinite(proposal.updatedAt) &&
    proposal.createdAt >= 0 &&
    proposal.updatedAt >= proposal.createdAt &&
    sourceIsValid(proposal.source)
  );
}

export function parseProposal(raw: string, key: DocKey): MemoryProposal {
  const stored = parseJson(raw, key);
  assertSchemaVersion(stored, key);
  const proposalDocument = { ...stored };
  delete proposalDocument.schemaVersion;
  const proposal = proposalDocument as unknown as MemoryProposal;
  if (!envelopeIsValid(proposal)) {
    throw new MemoryError('corrupt-record', `记忆候选 ${key} 缺少必需字段。`);
  }
  try {
    validateProposalInput(proposal);
  } catch (cause) {
    throw new MemoryError('corrupt-record', `记忆候选 ${key} 包含不可审核的内容。`, {
      cause,
    });
  }
  return proposal;
}

function validateOperation(input: MemoryProposalInput): void {
  if (input.operation === 'add') {
    if (
      input.suggested?.scope === undefined ||
      input.suggested.text === undefined ||
      input.suggested.text.trim() === ''
    ) {
      throw invalidProposal('新增候选必须包含作用域与非空正文。');
    }
  } else if (input.target === undefined) {
    throw invalidProposal('更新或删除候选必须包含目标标识与预期修订。');
  }
}

function validateTarget(input: MemoryProposalInput): void {
  const target = input.target;
  if (target === undefined) {
    return;
  }
  if (
    target.id.trim() === '' ||
    !Number.isInteger(target.expectedRevision) ||
    target.expectedRevision < 1
  ) {
    throw invalidProposal('候选目标必须包含非空标识与正整数预期修订。');
  }
  if (!PERSISTENT_MEMORY_SCOPES.includes(target.scope)) {
    throw invalidProposal('持久候选的目标作用域只能是 user 或 workspace。');
  }
}

function validateSuggestion(input: MemoryProposalInput): void {
  const suggested = input.suggested;
  if (suggested?.scope !== undefined && !MEMORY_SCOPES.includes(suggested.scope)) {
    throw invalidProposal('候选作用域无效。');
  }
  if (suggested?.scope !== undefined && !PERSISTENT_MEMORY_SCOPES.includes(suggested.scope)) {
    throw invalidProposal('持久候选的作用域只能是 user 或 workspace。');
  }
  if (suggested?.recall !== undefined && !MEMORY_RECALL_POLICIES.includes(suggested.recall)) {
    throw invalidProposal('候选召回策略无效。');
  }
}

export function validateProposalInput(input: MemoryProposalInput): void {
  if (input.id !== undefined && input.id.trim() === '') {
    throw invalidProposal('候选标识不能为空。');
  }
  if (input.id !== undefined) {
    assertProposalId(input.id);
  }
  if (typeof input.reason !== 'string' || input.reason.trim() === '') {
    throw invalidProposal('候选理由不能为空。');
  }
  if (!sourceIsValid(input.source)) {
    throw invalidProposal('候选来源必须包含有效的会话、运行、日志区间与提示词版本。');
  }
  validateOperation(input);
  validateTarget(input);
  validateSuggestion(input);
}

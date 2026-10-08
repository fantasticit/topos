import { extensionDisplayOf } from '../protocol/projection-materialization.js';

import type { ReplayEntryContent, ReplayEntryKind } from './types.js';

type RecordValue = Readonly<Record<string, unknown>>;
type Guard = (value: unknown) => boolean;
type EntryOf<Kind extends ReplayEntryKind> = Extract<ReplayEntryContent, { readonly kind: Kind }>;

function enumValues<Value extends string>(values: Record<Value, true>): readonly string[] {
  return Object.keys(values);
}

const APPROVAL_MODES = enumValues({
  standard: true,
  strict: true,
  autonomous: true,
} satisfies Record<EntryOf<'approval-requested'>['mode'], true>);
const APPROVAL_MODE_SOURCES = enumValues({
  'user-default': true,
  'workspace-override': true,
} satisfies Record<EntryOf<'approval-requested'>['modeSource'], true>);
const APPROVAL_DECISIONS = enumValues({
  'allowed-once': true,
  rejected: true,
  cancelled: true,
  unavailable: true,
} satisfies Record<EntryOf<'approval-resolved'>['decision'], true>);
const APPROVAL_DECISION_SOURCES = enumValues({
  'hard-protection': true,
  'deny-rule': true,
  'allow-rule': true,
  'task-preapproval': true,
  'mode-policy': true,
  user: true,
  'no-channel': true,
  'audit-failure': true,
} satisfies Record<EntryOf<'approval-resolved'>['source'], true>);
const TOOL_ERROR_CODES = enumValues({
  'invalid-input': true,
  'path-outside-workspace': true,
  'file-not-read': true,
  'no-match': true,
  'multiple-matches': true,
  'resource-not-found': true,
  'artifact-not-found': true,
  'artifact-cleaned': true,
  'approval-target-changed': true,
  'read-failed': true,
  'write-failed': true,
  'read-only-mode': true,
  'sandbox-denied': true,
  'sandbox-unavailable': true,
  'sandbox-mode-not-confinable': true,
  'enforcement-insufficient': true,
  'sandbox-runner-failure': true,
  'launch-failed': true,
  timeout: true,
  'command-failed': true,
  'search-failed': true,
  'external-tool-failed': true,
  'external-tool-unavailable': true,
} satisfies Record<NonNullable<EntryOf<'orphan-tool-result'>['code']>, true>);

const isString: Guard = (value) => typeof value === 'string';
const isNumber: Guard = (value) => typeof value === 'number' && Number.isFinite(value);
const isBoolean: Guard = (value) => typeof value === 'boolean';
const isRecord: Guard = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isUnknown: Guard = () => true;
const isStringArray: Guard = (value) =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');
const isStringRecord: Guard = (value) =>
  isRecord(value) && Object.values(value as RecordValue).every((item) => typeof item === 'string');

function arrayOf(itemGuard: Guard): Guard {
  return (value) => Array.isArray(value) && value.every(itemGuard);
}

function oneOf(values: readonly string[]): Guard {
  const allowed = new Set<string>(values);
  return (value) => typeof value === 'string' && allowed.has(value);
}

function hasShape(
  record: RecordValue,
  required: Readonly<Record<string, Guard>>,
  optional: Readonly<Record<string, Guard>> = {},
): boolean {
  return (
    Object.entries(required).every(([key, guard]) => guard(record[key])) &&
    Object.entries(optional).every(
      ([key, guard]) => record[key] === undefined || guard(record[key]),
    )
  );
}

const isToolInputSchema: Guard = (value) =>
  isRecord(value) &&
  hasShape(
    value as RecordValue,
    { type: oneOf(['object']), properties: isRecord },
    { required: isStringArray },
  );

const isRunToolDefinition: Guard = (value) =>
  isRecord(value) &&
  hasShape(value as RecordValue, {
    name: isString,
    description: isString,
    inputSchema: isToolInputSchema,
  });

const isReplayToolCall: Guard = (value) =>
  isRecord(value) &&
  hasShape(
    value as RecordValue,
    { callId: isString, name: isString, seq: isNumber },
    {
      input: isUnknown,
      malformedInput: isString,
      outcome: oneOf(['ok', 'error']),
      code: oneOf(TOOL_ERROR_CODES),
      outputChars: isNumber,
      outputPreview: isString,
      outputTruncated: isBoolean,
      resultSeq: isNumber,
      at: isNumber,
      durationMs: isNumber,
    },
  );

/** presented 的展示上限：这一页是一行标签 + 一行说明，正文另有展开区。 */
const PRESENTED_LIMITS = { tag: 16, summary: 96, title: 120 } as const;

const isNonEmptyString: Guard = (value) => typeof value === 'string' && value !== '';

const isPresentedDisplay: Guard = (value) => {
  const display = extensionDisplayOf(value);
  return (
    display !== undefined &&
    display.title.length <= PRESENTED_LIMITS.title &&
    (display.tag ?? '').length <= PRESENTED_LIMITS.tag &&
    (display.summary ?? '').length <= PRESENTED_LIMITS.summary
  );
};

const entryValidators = {
  'session-started': (record) => hasShape(record, { sessionId: isString }, { cwd: isString }),
  'session-forked': (record) =>
    hasShape(record, {
      parentSessionId: isString,
      parentSeq: isNumber,
      seedCount: isNumber,
    }),
  'system-prompt': (record) =>
    hasShape(
      record,
      { text: isString },
      { sections: isStringArray, promptHash: isString, inherited: isBoolean },
    ),
  'run-tools': (record) => hasShape(record, { tools: arrayOf(isRunToolDefinition) }),
  work: (record) => hasShape(record, { text: isString }, { workIds: isStringArray }),
  user: (record) => hasShape(record, { text: isString, attachments: isNumber }),
  assistant: (record) =>
    hasShape(
      record,
      { toolCalls: arrayOf(isReplayToolCall) },
      { text: isString, reasoning: isString },
    ),
  'approval-requested': (record) =>
    hasShape(
      record,
      {
        approvalId: isString,
        callId: isString,
        toolName: isString,
        actionSummary: isString,
        mode: oneOf(APPROVAL_MODES),
        modeSource: oneOf(APPROVAL_MODE_SOURCES),
      },
      { input: isUnknown, malformedInput: isString },
    ),
  'approval-resolved': (record) =>
    hasShape(
      record,
      {
        approvalId: isString,
        auditId: isString,
        decision: oneOf(APPROVAL_DECISIONS),
        source: oneOf(APPROVAL_DECISION_SOURCES),
      },
      {
        candidateId: isString,
        matchedRuleId: isString,
        matchedRuleIds: isStringArray,
        actualScope: isRecord,
        ruleScope: oneOf(['user', 'workspace', 'session']),
        ruleActive: isBoolean,
      },
    ),
  'compaction-summary': (record) =>
    hasShape(
      record,
      { text: isString, replacesThroughSeq: isNumber },
      { audience: isStringRecord },
    ),
  'compaction-lock': (record) =>
    hasShape(
      record,
      { phase: oneOf(['started', 'finished']), compactionId: isString },
      {
        throughSeq: isNumber,
        candidateSeq: isNumber,
        instruction: isString,
        audience: isStringRecord,
        outcome: oneOf(['completed', 'failed', 'abandoned']),
        reason: isString,
        summarySeq: isNumber,
      },
    ),
  'subagent-report': (record) =>
    hasShape(
      record,
      {
        text: isString,
        subagentId: isString,
        status: oneOf(['completed', 'failed', 'interrupted']),
      },
      { expert: isString },
    ),
  'member-wakeup': (record) =>
    hasShape(record, {
      text: isString,
      member: isString,
      workItemId: isString,
      status: oneOf(['completed', 'failed', 'interrupted']),
    }),
  notice: (record) =>
    hasShape(record, { level: oneOf(['info', 'warn']), message: isString }, { code: isString }),
  'orphan-tool-result': (record) =>
    hasShape(
      record,
      {
        callId: isString,
        name: isString,
        outcome: oneOf(['ok', 'error']),
        outputChars: isNumber,
      },
      {
        code: oneOf(TOOL_ERROR_CODES),
        outputPreview: isString,
        outputTruncated: isBoolean,
      },
    ),
  presented: (record) =>
    hasShape(
      record,
      { eventType: isString, owner: isNonEmptyString, display: isPresentedDisplay },
      { extType: isString },
    ),
  other: (record) =>
    hasShape(record, { eventType: isString }, { extType: isString, extensionPayload: isRecord }),
} satisfies Record<ReplayEntryKind, (record: RecordValue) => boolean>;

const entryFields = {
  'session-started': ['sessionId', 'cwd'],
  'session-forked': ['parentSessionId', 'parentSeq', 'seedCount'],
  'system-prompt': ['text', 'sections', 'promptHash', 'inherited'],
  'run-tools': ['tools'],
  work: ['text', 'workIds'],
  user: ['text', 'attachments'],
  assistant: ['text', 'reasoning', 'toolCalls'],
  'approval-requested': [
    'approvalId',
    'callId',
    'toolName',
    'actionSummary',
    'mode',
    'modeSource',
    'input',
    'malformedInput',
  ],
  'approval-resolved': [
    'approvalId',
    'auditId',
    'decision',
    'source',
    'candidateId',
    'matchedRuleId',
    'matchedRuleIds',
    'actualScope',
    'ruleScope',
    'ruleActive',
  ],
  'compaction-summary': ['text', 'replacesThroughSeq', 'audience'],
  'compaction-lock': [
    'phase',
    'compactionId',
    'throughSeq',
    'candidateSeq',
    'instruction',
    'audience',
    'outcome',
    'reason',
    'summarySeq',
  ],
  'subagent-report': ['text', 'subagentId', 'status', 'expert'],
  'member-wakeup': ['text', 'member', 'workItemId', 'status'],
  notice: ['level', 'message', 'code'],
  'orphan-tool-result': [
    'callId',
    'name',
    'outcome',
    'code',
    'outputChars',
    'outputPreview',
    'outputTruncated',
  ],
  presented: ['eventType', 'extType', 'owner', 'display'],
  other: ['eventType', 'extType', 'extensionPayload'],
} as const satisfies Record<ReplayEntryKind, readonly string[]>;

const ENVELOPE_FIELDS = ['seq', 'at', 'durationMs'] as const;

/** 运行时收窄 owner 输出；任何不满足公开联合的值都由 fold 降级为平台条目。 */
export function validReplayEntryContent(value: unknown): ReplayEntryContent | undefined {
  let cloned: unknown;
  try {
    cloned = structuredClone(value);
  } catch {
    return undefined;
  }
  if (!isRecord(cloned)) {
    return undefined;
  }
  const record = cloned as RecordValue;
  if (ENVELOPE_FIELDS.some((field) => Object.hasOwn(record, field))) {
    return undefined;
  }
  const kind = record.kind;
  if (typeof kind !== 'string') {
    return undefined;
  }
  const replayKind = kind as ReplayEntryKind;
  if (entryValidators[replayKind]?.(record) !== true) {
    return undefined;
  }
  const normalized: Record<string, unknown> = { kind: replayKind };
  for (const field of entryFields[replayKind]) {
    const fieldValue = record[field];
    if (fieldValue !== undefined) {
      normalized[field] = fieldValue;
    }
  }
  return normalized as ReplayEntryContent;
}

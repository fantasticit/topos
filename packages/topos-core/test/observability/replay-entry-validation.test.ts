import { describe, expect, it } from 'vitest';

import { validReplayEntryContent } from '@/observability/replay-entry-validation';
import type { ReplayEntryContent, ReplayEntryKind } from '@/observability/types';

const VALID_ENTRY_BY_KIND = {
  'session-started': { kind: 'session-started', sessionId: 'session-1', cwd: '/workspace' },
  'session-forked': {
    kind: 'session-forked',
    parentSessionId: 'session-parent',
    parentSeq: 12,
    seedCount: 3,
  },
  'system-prompt': {
    kind: 'system-prompt',
    text: '系统提示词',
    sections: ['identity', 'tools'],
    promptHash: 'sha256:prompt',
    inherited: true,
  },
  'run-tools': {
    kind: 'run-tools',
    tools: [
      {
        name: 'read',
        description: '读取文件',
        inputSchema: {
          type: 'object',
          properties: { path: { type: 'string' } },
          required: ['path'],
        },
      },
    ],
  },
  work: { kind: 'work', text: '处理迁移', workIds: ['work-1'] },
  user: { kind: 'user', text: '继续', attachments: 2 },
  assistant: {
    kind: 'assistant',
    text: '正在处理',
    reasoning: '先检查边界',
    toolCalls: [
      {
        callId: 'call-1',
        name: 'read',
        seq: 8,
        input: { path: 'README.md' },
        malformedInput: '旧日志中的原始入参',
        outcome: 'error',
        code: 'read-failed',
        outputChars: 128,
        outputPreview: '读取失败',
        outputTruncated: false,
        resultSeq: 9,
        at: 100,
        durationMs: 25,
      },
    ],
  },
  'approval-requested': {
    kind: 'approval-requested',
    approvalId: 'approval-1',
    callId: 'call-1',
    toolName: 'bash',
    actionSummary: '执行命令',
    mode: 'strict',
    modeSource: 'workspace-override',
    input: { command: 'pwd' },
    malformedInput: '旧日志中的原始入参',
  },
  'approval-resolved': {
    kind: 'approval-resolved',
    approvalId: 'approval-1',
    auditId: 'audit-1',
    decision: 'allowed-once',
    source: 'task-preapproval',
    candidateId: 'candidate-1',
    matchedRuleId: 'rule-1',
    matchedRuleIds: ['rule-1'],
    actualScope: {
      kind: 'command',
      shell: 'bash',
      cwd: '/workspace',
      sandboxMode: 'workspace-write',
      commandHash: 'sha256:command',
    },
    ruleScope: 'session',
    ruleActive: true,
  },
  'compaction-summary': {
    kind: 'compaction-summary',
    text: '压缩摘要',
    replacesThroughSeq: 21,
    audience: { agent: 'primary' },
  },
  'compaction-lock': {
    kind: 'compaction-lock',
    phase: 'started',
    compactionId: 'compaction-1',
    throughSeq: 21,
    candidateSeq: 20,
    instruction: '保留关键事实',
    audience: { agent: 'primary' },
  },
  'subagent-report': {
    kind: 'subagent-report',
    text: '子代理已完成',
    subagentId: 'subagent-1',
    status: 'completed',
    expert: 'reviewer',
  },
  'member-wakeup': {
    kind: 'member-wakeup',
    text: '成员已完成',
    member: 'reviewer',
    workItemId: 'work-1',
    status: 'completed',
  },
  notice: { kind: 'notice', level: 'warn', message: '需要关注', code: 'attention' },
  'orphan-tool-result': {
    kind: 'orphan-tool-result',
    callId: 'call-orphan',
    name: 'read',
    outcome: 'error',
    code: 'resource-not-found',
    outputChars: 12,
    outputPreview: '文件不存在',
    outputTruncated: false,
  },
  presented: {
    kind: 'presented',
    eventType: 'extension',
    extType: 'plugin.p_eA.card',
    owner: 'p_eA',
    display: { title: '合成卡片', tag: '合成' },
  },
  other: {
    kind: 'other',
    eventType: 'extension',
    extType: 'plugin.event',
    extensionPayload: { count: 2 },
  },
} as const satisfies {
  readonly [Kind in ReplayEntryKind]: Extract<ReplayEntryContent, { readonly kind: Kind }>;
};

const COMPACTION_FINISH_VARIANTS = [
  {
    kind: 'compaction-lock',
    phase: 'finished',
    compactionId: 'compaction-1',
    outcome: 'failed',
    reason: '模型调用失败',
  },
  {
    kind: 'compaction-lock',
    phase: 'finished',
    compactionId: 'compaction-2',
    outcome: 'completed',
    summarySeq: 22,
  },
] as const satisfies readonly Extract<ReplayEntryContent, { readonly kind: 'compaction-lock' }>[];

describe('validReplayEntryContent', () => {
  it('接受公开联合的每一种条目，以及压缩锁的真实收场形态', () => {
    const entries = [...Object.values(VALID_ENTRY_BY_KIND), ...COMPACTION_FINISH_VARIANTS];
    for (const entry of entries) {
      expect(validReplayEntryContent(entry)).toEqual(entry);
    }
  });

  it('拒绝无法快照或不是对象的 owner 输出', () => {
    expect(
      validReplayEntryContent({ kind: 'notice', level: 'info', message: () => '动态值' }),
    ).toBeUndefined();
    expect(validReplayEntryContent(['notice'])).toBeUndefined();
  });
});

describe('presented 条目校验（G2 / U5）', () => {
  const valid = {
    kind: 'presented',
    eventType: 'extension',
    extType: 'plugin.p_eA.card',
    owner: 'p_eA',
    display: { title: '合成', tag: '合成', summary: '一行', state: '完成' },
  };

  it('合法条目原样通过，多余字段丢弃', () => {
    expect(validReplayEntryContent({ ...valid, secret: 1 })).toEqual(valid);
  });

  it.each([
    ['owner 为空', { owner: '' }],
    ['display 缺标题', { display: { tag: '合成' } }],
    ['display 含未知键', { display: { title: '合成', html: '<b>' } }],
    ['标签超过 16 字', { display: { title: '合成', tag: '一'.repeat(17) } }],
    ['摘要超过 96 字', { display: { title: '合成', summary: '一'.repeat(97) } }],
    ['标题超过 120 字', { display: { title: '一'.repeat(121) } }],
  ])('%s 时拒收', (_label, patch) => {
    expect(validReplayEntryContent({ ...valid, ...patch })).toBeUndefined();
  });
});

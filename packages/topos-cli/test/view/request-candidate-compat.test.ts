import { expect, it } from 'vitest';
import type { ApprovalCandidate, RequestFrame } from '@topos/core/protocol';
import { admitRequest, replyPayloadOf } from '@/view/requests.js';

function request(candidates: readonly ApprovalCandidate[]): RequestFrame {
  return {
    v: 2,
    vMinor: 99,
    runId: 'r',
    seq: 1,
    ts: 1,
    kind: 'request',
    id: 'p',
    request: {
      type: 'permission',
      toolName: 'T',
      callId: 'c',
      violation: { kind: 'host.tool', tool: 'T' },
      candidates,
    },
  };
}

const unknown = [
  { id: 'future-scope', action: 'allow', scope: 'future' },
  { id: 'future-target', action: 'allow', scope: 'workspace', matcher: { kind: 'future' } },
] as unknown as readonly ApprovalCandidate[];

it('未知候选被跳过，已知候选仍以原候选编号回答', () => {
  const result = admitRequest(
    request([...unknown, { id: 'once', action: 'allow', scope: 'call' }]),
  );
  expect(result.verdict).toBe('prompt');
  if (result.verdict !== 'prompt' || result.prompt.body.kind !== 'approval') {
    throw new Error('缺少审批');
  }
  expect(result.prompt.body.candidates?.map((item) => item.id)).toEqual(['once']);
  expect(
    replyPayloadOf(result.prompt.body, { kind: 'approval', choice: 'allow', candidateId: 'once' }),
  ).toEqual({ type: 'permission', decision: 'allowed-once', candidateId: 'once' });
});

it('所有候选都未知时返回无通道，不退回旧版允许按钮', () => {
  const result = admitRequest(request(unknown));
  expect(result).toMatchObject({
    verdict: 'unsupported',
    reply: { type: 'permission', decision: 'unavailable' },
  });
});

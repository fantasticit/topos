import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import type { ServerFrame } from '@topos/core/protocol';

afterEach(cleanup);

it('自动拒绝不进入普通活动折叠，工具行保留终态与真实失败原因', async () => {
  const user = userEvent.setup();
  const reason = 'rule denied call 47';
  const transcript = applyFrame(emptyTranscript(), {
    v: 1,
    runId: 'r',
    seq: 1,
    ts: 1,
    kind: 'event',
    event: {
      type: 'tool.finished',
      callId: 'denied-call',
      name: 'PowerShell',
      kind: 'exec',
      status: 'rejected',
      durationMs: 0,
      error: { code: 'invalid-input', message: reason, retryable: false },
    },
  } as ServerFrame);
  expect(transcript.rows.find((row) => row.callId === 'denied-call')).toMatchObject({
    status: 'rejected',
    reason,
    frozen: true,
  });
  render(<TranscriptPane transcript={transcript} session={undefined} />);
  const tool = document.querySelector('[data-call-id="denied-call"][data-row="tool"]');
  expect(tool?.getAttribute('data-status')).toBe('rejected');
  await user.click(tool?.querySelector('[data-process-toggle]') as HTMLElement);
  expect(tool?.querySelector('[data-process-detail="reason"]')?.textContent).toBe(reason);
  expect(tool?.closest('[data-activity-group]')).toBeNull();
});

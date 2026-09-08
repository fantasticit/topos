import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { emptyTranscript } from '@/features/conversation/model/transcript/transcript-model.js';
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { RequestCard } from '@/features/conversation/ui/requests/RequestCard.js';
import {
  RequestInteractionProvider,
  RequestWaiting,
} from '@/features/conversation/ui/requests/RequestInteractionProvider.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

const pending = {
  id: 'q',
  request: { type: 'input' as const, prompt: '选择输出', choices: [{ id: 'a', label: '文档' }] },
};
const row = {
  id: 'q',
  kind: 'request',
  requestType: 'input',
  preview: pending.request.prompt,
  frozen: false,
  status: 'pending',
} as GuiRow;
afterEach(cleanup);
it('表单在转录内唯一呈现，提交中不重复，失败后保留选择可重试', async () => {
  let settle: (ok: boolean) => void = () => undefined;
  const onAnswer = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        settle = resolve;
      }),
  );
  const user = userEvent.setup();
  const view = render(
    <RequestInteractionProvider pending={pending} onAnswer={onAnswer}>
      <RequestCard row={row} />
      <RequestWaiting />
    </RequestInteractionProvider>,
  );
  expect(document.querySelector('[data-request="q"] [data-composer-answer="q"]')).not.toBeNull();
  expect(document.querySelectorAll('[data-composer-answer="q"]')).toHaveLength(1);
  await user.click(view.getByRole('radio'));
  await user.click(document.querySelector('[data-answer-submit]')!);
  await user.click(document.querySelector('[data-answer-submit]')!);
  expect(onAnswer).toHaveBeenCalledTimes(1);
  settle(false);
  await waitFor(() => expect(document.querySelector('[role="alert"]')).not.toBeNull());
  expect((view.getByRole('radio') as HTMLInputElement).checked).toBe(true);
  await user.click(document.querySelector('[data-answer-submit]')!);
  expect(onAnswer).toHaveBeenCalledTimes(2);
  settle(true);
});
it('非队头与历史请求无作答控件', () => {
  render(
    <RequestInteractionProvider pending={pending} onAnswer={async () => true}>
      <RequestCard row={{ ...row, id: 'later' }} />
      <RequestCard row={{ ...row, frozen: true, status: 'answered', answerValue: '文档' }} />
    </RequestInteractionProvider>,
  );
  expect(document.querySelector('[data-composer-answer]')).toBeNull();
});

it('超过显示窗口后队头仍有唯一的作答表单', () => {
  const rows: GuiRow[] = [
    row,
    ...Array.from({ length: 410 }, (_, seq) => ({
      id: `tool-${seq}`,
      kind: 'tool' as const,
      seq: seq + 1,
      frozen: true,
      toolName: 'Read',
    })),
  ];
  render(
    <RequestInteractionProvider pending={pending} onAnswer={async () => true}>
      <TranscriptPane
        transcript={{ ...emptyTranscript(), rows }}
        session={{
          sessionId: 's',
          workspaceId: 'w',
          phase: 'needs-input',
          pendingRequests: [pending],
        }}
      />
      <RequestWaiting />
    </RequestInteractionProvider>,
  );
  expect(document.querySelectorAll('[data-composer-answer="q"]')).toHaveLength(1);
});

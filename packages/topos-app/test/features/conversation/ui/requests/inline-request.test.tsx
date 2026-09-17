import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { emptyTranscript } from '@/features/conversation/model/transcript/transcript-model.js';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { RequestCard } from '@/features/conversation/ui/requests/RequestCard.js';
import { RequestInteractionProvider } from '@/features/conversation/ui/requests/RequestInteractionProvider.js';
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
it('表单只在输入区呈现，提交中不重复，失败后保留选择可重试', async () => {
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
      <AppComposer
        workspaceId="w"
        sandboxMode="workspace-write"
        placement="transcript"
        dispatch={() => undefined}
        busy
        pending={pending}
      />
    </RequestInteractionProvider>,
  );
  expect(document.querySelector('[data-request="q"] [data-composer-answer="q"]')).toBeNull();
  expect(
    document.querySelectorAll('[data-composer="true"] [data-composer-answer="q"]'),
  ).toHaveLength(1);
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
      <AppComposer
        workspaceId="w"
        sandboxMode="workspace-write"
        placement="transcript"
        dispatch={() => undefined}
        busy
        pending={pending}
      />
    </RequestInteractionProvider>,
  );
  expect(
    document.querySelectorAll('[data-composer="true"] [data-composer-answer="q"]'),
  ).toHaveLength(1);
});

it('外部回答移出待决名单后输入区和记录均不再提供作答控件', () => {
  const content = (answered: boolean) => (
    <RequestInteractionProvider
      pending={answered ? undefined : pending}
      onAnswer={async () => true}
    >
      <RequestCard row={{ ...row, frozen: answered }} />
      <AppComposer
        workspaceId="w"
        sandboxMode="workspace-write"
        placement="transcript"
        dispatch={() => undefined}
        busy
        {...(answered ? {} : { pending })}
      />
    </RequestInteractionProvider>
  );
  const view = render(content(false));
  expect(document.querySelectorAll('[data-composer-answer]')).toHaveLength(1);
  /*
   * 卡片不再是原生 `<details>`（换掉的理由见 `RequestCard.tsx`），判据因此从
   * `[open]` 挪到 `aria-expanded`——那才是这一版对读屏软件说"开着还是合着"的地方，
   * 而且正文收起时还得连着 `inert` 一起翻，光看一个属性钉不住"真的收回去了"。
   */
  fireEvent.click(document.querySelector('[data-request-disclosure]')!);
  expect(document.querySelector('[data-request-disclosure]')?.getAttribute('aria-expanded')).toBe(
    'true',
  );
  expect(document.querySelector('[data-request-body]')?.hasAttribute('inert')).toBe(false);
  view.rerender(content(true));
  expect(document.querySelector('[data-composer-answer]')).toBeNull();
  expect(document.querySelector('[data-request-disclosure]')?.getAttribute('aria-expanded')).toBe(
    'false',
  );
  expect(document.querySelector('[data-request-body]')?.hasAttribute('inert')).toBe(true);
});

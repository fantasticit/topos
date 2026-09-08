import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { ComposerAnswer } from '@/features/conversation/ui/requests/ComposerAnswer.js';
import type { PendingRequest } from '@/platform/host/contracts/pending-request.js';
import type { RequestAnswer } from '@/features/conversation/model/requests/pending-request.js';

afterEach(cleanup);

it('通配范围可查看但选择不授权，显式确认只提交宿主编号', async () => {
  const user = userEvent.setup();
  const replies: RequestAnswer[] = [];
  const request = pending.request;
  if (request.type !== 'permission') {
    throw new Error('需要审批夹具');
  }
  const view = render(
    <ComposerAnswer
      pending={{
        ...pending,
        request: {
          ...request,
          candidates: [
            ...(request.candidates ?? []),
            {
              id: 'pattern',
              action: 'allow',
              scope: 'workspace',
              matcher: {
                kind: 'command-pattern',
                shell: target.shell,
                cwd: target.cwd,
                sandboxMode: target.sandboxMode,
                patterns: ['Get-Content *'],
              },
            },
          ],
        },
      }}
      onAnswer={(value) => replies.push(value)}
    />,
  );
  await user.click(document.querySelector('[data-scope-options] summary')!);
  await user.click(view.getByRole('combobox'));
  await user.click(
    document.querySelector('.ant-select-dropdown [data-answer-candidate="pattern"]')!,
  );
  expect(replies).toEqual([]);
  expect(document.querySelector('[data-command-patterns]')?.textContent).toBe('Get-Content *');
  expect(document.querySelector('[data-command-original]')?.hasAttribute('open')).toBe(true);
  expect(document.querySelector('[data-approval-command]')?.textContent).toBe(request.command);
  await user.click(document.querySelector('[data-answer-confirm]')!);
  expect(replies).toEqual([
    { type: 'permission', decision: 'allowed-once', candidateId: 'pattern' },
  ]);
});

it('工作区拒绝明确选择后回传拒绝编号，拒绝本次不沿用长期候选', async () => {
  const user = userEvent.setup();
  const replies: RequestAnswer[] = [];
  const view = render(
    <ComposerAnswer pending={pending} onAnswer={(value) => replies.push(value)} />,
  );
  await user.click(document.querySelector('[data-scope-options] summary')!);
  await user.click(view.getByRole('combobox'));
  await user.click(document.querySelector('.ant-select-dropdown [data-answer-candidate="never"]')!);
  expect(
    document.querySelector('[data-denial-behavior]')?.getAttribute('data-denial-behavior'),
  ).toBe('rule');
  expect(replies).toEqual([]);
  await user.click(document.querySelector('[data-answer-confirm]')!);
  view.rerender(
    <ComposerAnswer
      pending={{ ...pending, id: 'new' }}
      onAnswer={(value) => replies.push(value)}
    />,
  );
  await user.click(document.querySelector('[data-answer-reject]')!);
  expect(replies).toEqual([
    { type: 'permission', decision: 'rejected', candidateId: 'never' },
    { type: 'permission', decision: 'rejected', candidateId: 'no' },
  ]);
});

it('新审批恢复一次授权，Esc 取消并在卸载后归还焦点', async () => {
  const user = userEvent.setup();
  const replies: RequestAnswer[] = [];
  const origin = document.createElement('button');
  document.body.append(origin);
  origin.focus();
  const view = render(
    <ComposerAnswer pending={pending} onAnswer={(value) => replies.push(value)} />,
  );
  expect(document.activeElement?.getAttribute('data-composer-answer')).toBe(pending.id);
  await user.click(document.querySelector('[data-scope-options] summary')!);
  await user.click(view.getByRole('combobox'));
  await user.click(
    document.querySelector('.ant-select-dropdown [data-answer-candidate="workspace"]')!,
  );
  view.rerender(
    <ComposerAnswer
      pending={{ ...pending, id: 'compact-2' }}
      onAnswer={(value) => replies.push(value)}
    />,
  );
  expect(
    document.querySelector('[data-candidate-range]')?.getAttribute('data-candidate-range'),
  ).toBe('once');
  await user.keyboard('{Escape}');
  expect(replies).toEqual([{ type: 'permission', decision: 'cancelled' }]);
  view.unmount();
  expect(document.activeElement).toBe(origin);
  origin.remove();
});

it('审批空白回车不授权，明确聚焦确认键后回车提交所选候选', async () => {
  const user = userEvent.setup();
  const replies: RequestAnswer[] = [];
  const view = render(
    <ComposerAnswer pending={pending} onAnswer={(value) => replies.push(value)} />,
  );
  await user.keyboard('{Enter}');
  expect(replies).toEqual([]);
  await user.click(document.querySelector('[data-scope-options] summary')!);
  await user.click(view.getByRole('combobox'));
  await user.click(document.querySelector('.ant-select-dropdown [data-answer-candidate="task"]')!);
  (document.querySelector('[data-answer-confirm]') as HTMLButtonElement).focus();
  await user.keyboard('{Enter}');
  expect(replies).toEqual([{ type: 'permission', decision: 'allowed-once', candidateId: 'task' }]);
});

const target = {
  kind: 'command',
  shell: 'powershell',
  cwd: 'D:\\Projects\\topos',
  commandHash: 'a'.repeat(64),
  sandboxMode: 'danger-full-access',
} as const;
const pending: PendingRequest = {
  id: 'compact-1',
  request: {
    type: 'permission',
    target,
    command: 'Get-Content README.md',
    violation: { ...target, kind: 'command.exact', command: 'Get-Content README.md' },
    candidates: [
      { id: 'once', action: 'allow', scope: 'call' },
      { id: 'task', action: 'allow', scope: 'session', matcher: target },
      { id: 'workspace', action: 'allow', scope: 'workspace', matcher: target },
      { id: 'no', action: 'deny', scope: 'call' },
      { id: 'never', action: 'deny', scope: 'workspace', matcher: target },
    ],
  },
};

it('先选择真实候选再确认，完整命令与范围可读，动作不进入内容滚动区', async () => {
  const user = userEvent.setup();
  const replies: RequestAnswer[] = [];
  const view = render(
    <ComposerAnswer pending={pending} onAnswer={(value) => replies.push(value)} />,
  );
  await user.click(document.querySelector('[data-scope-options] summary')!);
  await user.click(view.getByRole('combobox'));
  await user.click(
    document.querySelector('.ant-select-dropdown [data-answer-candidate="workspace"]')!,
  );
  expect(replies).toEqual([]);
  expect(document.querySelector('[data-candidate-range="workspace"]')?.textContent).toContain(
    target.cwd,
  );
  expect(document.querySelectorAll('[data-approval-command]')).toHaveLength(1);
  expect(document.querySelector('[data-approval-command]')?.textContent).toBe(
    'Get-Content README.md',
  );
  expect(document.querySelector('[data-approval-details]')?.hasAttribute('open')).toBe(false);
  const scroll = document.querySelector('[data-permission-scroll]');
  expect(scroll?.querySelector('[data-approval-command]')).not.toBeNull();
  expect(scroll?.querySelector('[data-answer-confirm]')).toBeNull();
  await user.click(document.querySelector('[data-answer-confirm]')!);
  expect(replies).toEqual([
    { type: 'permission', decision: 'allowed-once', candidateId: 'workspace' },
  ]);
});

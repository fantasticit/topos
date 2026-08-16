/**
 * composer 队头应答：审批回车不提交；kernel / 未知没有允许键；选择题带 choiceId。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { AppComposer } from '@/AppComposer.js';
import { ComposerAnswer } from '@/ComposerAnswer.js';
import type { PendingRequest } from '@/pending-request.js';

afterEach(cleanup);

const head: PendingRequest = {
  id: 'ap1',
  request: {
    type: 'permission',
    violation: { kind: 'path.outside', path: '/x', workspaceRoot: '/w', access: 'write' },
  },
};

const kernelPending: PendingRequest = {
  id: 'ap-k',
  request: {
    type: 'permission',
    violation: {
      kind: 'path.outside',
      path: '/x',
      workspaceRoot: '/w',
      access: 'write',
      enforcedBy: 'kernel',
    },
  },
};

const choicePending: PendingRequest = {
  id: 'q1',
  request: {
    type: 'input',
    prompt: '哪一个？',
    choices: [
      { id: 'e', label: '东' },
      { id: 'w', label: '西' },
    ],
  },
};

describe('composer 应答面', () => {
  it('审批回车不提交，允许一次才发 session.answer', async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    render(
      <AppComposer
        workspaceId="w"
        sandboxMode="workspace-write"
        placement="transcript"
        dispatch={() => undefined}
        pending={head}
        onAnswer={(payload) => calls.push(payload)}
      />,
    );
    expect(document.querySelector('[data-composer-input]')).toBeNull();
    expect(document.querySelector('[data-skill-toggle]')).toBeNull();
    expect(document.querySelector('[data-composer-model]')).not.toBeNull();
    expect(document.querySelector('[data-permission-pick]')).not.toBeNull();
    await user.keyboard('{Enter}');
    expect(calls).toEqual([]);
    await user.click(document.querySelector('[data-answer-allow]')!);
    expect(calls).toEqual([{ type: 'permission', decision: 'allowed-once' }]);
  });

  it('kernel 越界没有允许键', () => {
    render(<ComposerAnswer pending={kernelPending} onAnswer={() => undefined} />);
    expect(document.querySelector('[data-answer-allow]')).toBeNull();
    expect(document.querySelector('[data-answer-reject]')).not.toBeNull();
  });

  it('未知请求没有审批键，无法应答提交 unavailable', async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    render(
      <ComposerAnswer
        pending={{
          id: 'u1',
          request: { type: '$unknown', unknownType: 'x', payload: {} },
        }}
        onAnswer={(payload) => calls.push(payload)}
      />,
    );
    expect(document.querySelector('[data-answer-allow]')).toBeNull();
    expect(document.querySelector('[data-answer-reject]')).toBeNull();
    expect(document.querySelector('[data-answer-cancel]')).toBeNull();
    await user.click(document.querySelector('[data-answer-unavailable]')!);
    expect(calls).toEqual([{ type: 'input', outcome: 'unavailable' }]);
  });

  it('选择题提交带 choiceId', async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    render(<ComposerAnswer pending={choicePending} onAnswer={(payload) => calls.push(payload)} />);
    expect(document.querySelector('[data-composer-input]')).toBeNull();
    expect(document.querySelector('[data-answer-text]')).toBeNull();
    await user.click(document.querySelector('[data-answer-choice="e"]')!);
    expect(calls).toEqual([{ type: 'input', outcome: 'answered', choiceId: 'e', value: '东' }]);
  });

  it('多行提问回车不调用 onAnswer', async () => {
    const user = userEvent.setup();
    const calls: unknown[] = [];
    render(
      <ComposerAnswer
        pending={{
          id: 'q1',
          request: { type: 'input', prompt: '?', multiline: true },
        }}
        onAnswer={(payload) => calls.push(payload)}
      />,
    );
    const field = document.querySelector('[data-answer-text]') as HTMLElement;
    field.focus();
    await user.keyboard('hi{Enter}');
    expect(calls).toEqual([]);
  });

  it('pending.id 换成另一条时文本草稿清空', async () => {
    const user = userEvent.setup();
    const pendingOf = (id: string): PendingRequest => ({
      id,
      request: { type: 'input', prompt: '?' },
    });
    const { rerender } = render(
      <ComposerAnswer pending={pendingOf('q1')} onAnswer={() => undefined} />,
    );
    const field = document.querySelector('[data-answer-text]') as HTMLTextAreaElement;
    await user.type(field, 'hello');
    expect(field.value).toBe('hello');
    rerender(<ComposerAnswer pending={pendingOf('q2')} onAnswer={() => undefined} />);
    expect((document.querySelector('[data-answer-text]') as HTMLTextAreaElement).value).toBe('');
  });
});

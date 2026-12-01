/**
 * 任务卡按失败类别给恢复：程序更新给「重新授权本机程序」（一次确认检查与运行两份授权），
 * 平台拒绝启动不把内部拒绝码摆到界面上；说不出类别的保持原样。断言看动作标识与类别值。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { ExternalAgentPort, ExternalTaskView } from '@/surface/model/types.js';
import { TaskFailure } from '@/surface/ui/TaskFailure.js';

afterEach(cleanup);

function task(extra: Partial<ExternalTaskView>): ExternalTaskView {
  return {
    id: 't1',
    sessionId: 's',
    ownerSessionId: 'o',
    profile: { id: 'rt', name: '示例运行时', provider: 'codex', command: 'codex', enabled: true },
    task: '示例任务',
    status: 'failed',
    revision: 1,
    directory: { cwd: '/tmp', project: '/tmp' },
    ...extra,
  } as ExternalTaskView;
}

function port(authorize = vi.fn(async () => true)) {
  return { authorize } as unknown as ExternalAgentPort & { authorize: typeof authorize };
}

it('程序更新：给出重新授权动作，一次请求两份授权', async () => {
  const p = port();
  const view = render(
    <TaskFailure task={task({ failureCause: 'program-changed' })} port={p} onRetry={() => {}} />,
  );
  expect(
    view.container.querySelector('[data-external-failure-cause="program-changed"]'),
  ).not.toBeNull();
  fireEvent.click(view.container.querySelector('[data-external-failure-action="reauthorize"]')!);
  await waitFor(() => expect(p.authorize).toHaveBeenCalledOnce());
  expect(p.authorize.mock.calls[0]).toEqual([expect.objectContaining({ id: 'rt' }), 'both']);
});

it.each([['signed-out'], ['platform-denied'], [undefined]] as const)(
  '类别 %s 不摆重新授权动作',
  (cause) => {
    const view = render(
      <TaskFailure
        task={task(cause === undefined ? {} : { failureCause: cause })}
        port={port()}
        onRetry={() => {}}
      />,
    );
    expect(view.container.querySelector('[data-external-failure-action]')).toBeNull();
    expect(view.container.querySelector('[data-external-retry]')).not.toBeNull();
  },
);

it('平台拒绝启动时界面不出现内部拒绝码', () => {
  const view = render(
    <TaskFailure
      task={task({
        failureCause: 'platform-denied',
        error: 'process capability 拒绝启动：plugin-inactive',
      })}
      port={port()}
    />,
  );
  expect(view.container.textContent).not.toContain('plugin-inactive');
});

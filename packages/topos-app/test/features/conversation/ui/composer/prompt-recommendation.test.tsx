import userEvent from '@testing-library/user-event';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { ComposerToolbarProvider } from '@/features/conversation/ui/composer/composer-toolbar-context.js';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import {
  TaskSessionContext,
  type TaskSessionPort,
} from '@/features/conversation/ui/tasks/task-session-context.js';
import type { HostBridge } from '@/platform/host/contracts/host-bridge.js';

afterEach(cleanup);
const suggestion = '比较这些方案的风险';
function fixture(
  generate: (id: string) => Promise<unknown> = async () => ({
    status: 'completed',
    result: suggestion,
  }),
) {
  const prefix = crypto.randomUUID();
  const send = vi.fn();
  const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'auxiliary.route.get') {
      return { revision: 1, value: { enabled: true, profileIds: ['m'] } };
    }
    if (method === 'task.history.read') {
      return { historyRevision: 4 };
    }
    if (method === 'auxiliary.generate') {
      return generate(String(params?.sessionId));
    }
    return {};
  });
  const bridge: HostBridge = {
    call,
    attach: vi.fn(),
    subscribe: () => () => undefined,
    close: vi.fn(),
    closed: new Promise(() => undefined),
  };
  const session = (id: string): TaskSessionPort => ({
    ref: { workspaceId: 'w', sessionId: id },
    rows: [{ id: 'r', seq: 1, kind: 'text', role: 'assistant', text: '已有回答', frozen: true }],
    phase: 'idle',
    modelProfileId: 'm',
    sandboxMode: 'read-only',
    sessions: [],
    replace: vi.fn(),
  });
  const tree = (id: string) => (
    <TaskRuntimeProvider
      bridge={bridge}
      workspaceId="w"
      workspaces={[]}
      refresh={async () => undefined}
      open={vi.fn()}
      create={async () => undefined}
      select={async () => undefined}
      prefill={vi.fn()}
      configureModel={vi.fn()}
      modelReady
    >
      <TaskSessionContext.Provider value={session(id)}>
        <ComposerToolbarProvider>
          <AppComposer
            workspaceId="w"
            draftKey={`${prefix}/${id}`}
            sandboxMode="read-only"
            placement="transcript"
            dispatch={vi.fn()}
            onSend={send}
            onStop={vi.fn()}
            modelReady
            busy={false}
          />
        </ComposerToolbarProvider>
      </TaskSessionContext.Provider>
    </TaskRuntimeProvider>
  );
  const view = render(tree('one'));
  return {
    view,
    call,
    send,
    switchTo: (id: string) => view.rerender(tree(id)),
    editor: () => view.container.querySelector<HTMLElement>('[data-composer-input]')!,
  };
}
it('当前历史自动生成建议，Tab 写入可编辑草稿但不发送', async () => {
  const f = fixture();
  await waitFor(() =>
    expect(f.call.mock.calls.some(([method]) => method === 'auxiliary.generate')).toBe(true),
  );
  await act(async () => undefined);
  fireEvent.keyDown(f.editor(), { key: 'Tab' });
  expect(f.editor().textContent).toBe(suggestion);
  expect(f.send).not.toHaveBeenCalled();
});
it('切换会话后拒收迟到建议，Shift+Tab 不写入也不发送', async () => {
  let resolve!: (value: unknown) => void;
  const f = fixture((id) =>
    id === 'one'
      ? new Promise((done) => {
          resolve = done;
        })
      : Promise.resolve({ status: 'completed', result: '当前会话建议' }),
  );
  await waitFor(() => expect(resolve).toBeTypeOf('function'));
  f.switchTo('two');
  await waitFor(() =>
    expect(f.call.mock.calls.filter(([m]) => m === 'auxiliary.generate')).toHaveLength(2),
  );
  await act(async () => {
    resolve({ status: 'completed', result: '过期建议' });
  });
  fireEvent.keyDown(f.editor(), { key: 'Tab', shiftKey: true });
  expect(f.editor().textContent).toBe('');
  fireEvent.keyDown(f.editor(), { key: 'Tab' });
  expect(f.editor().textContent).toBe('当前会话建议');
  expect(f.send).not.toHaveBeenCalled();
});

it('生成期间开始输入时保留用户草稿，迟到建议和 Tab 都不能覆盖它', async () => {
  let resolve!: (value: unknown) => void;
  const f = fixture(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  await waitFor(() => expect(resolve).toBeTypeOf('function'));
  await userEvent.setup().type(f.editor(), '我的草稿');
  await act(async () => {
    resolve({ status: 'completed', result: '迟到建议' });
  });
  fireEvent.keyDown(f.editor(), { key: 'Tab' });
  expect(f.editor().textContent).toBe('我的草稿');
  expect(f.send).not.toHaveBeenCalled();
});

/**
 * 导出对话框的正文结构：缺省带上这条回答对应的提问，提问（右对齐气泡）在上、回答在下；
 * 没有提问时不画气泡。只断言结构与先后，不断言文案与颜色。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MessageImageExport } from '@/features/conversation/ui/transcript/MessageImageExport.js';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import { TaskSessionContext } from '@/features/conversation/ui/tasks/task-session-context.js';

afterEach(cleanup);

const ANCHOR = { seq: 4, historyRevision: 1 } as never;

function mount(messages: readonly { role: string; text: string; anchor: { seq: number } }[]) {
  const bridge = {
    call: vi.fn(async (method: string) => {
      if (method === 'task.history.export-content') {
        return { text: '回答正文', attachments: [] };
      }
      if (method === 'task.history.read') {
        return { historyRevision: 1, messages };
      }
      return {};
    }),
    subscribe: () => () => undefined,
  };
  return render(
    <TaskRuntimeProvider
      bridge={bridge as never}
      workspaceId="w"
      workspaces={[{ id: 'w', name: '测试工作区' }]}
      refresh={async () => undefined}
      open={() => undefined}
      create={async () => undefined}
      select={async () => undefined}
      prefill={() => undefined}
      configureModel={() => undefined}
      modelReady
    >
      <TaskSessionContext.Provider
        value={{
          ref: { workspaceId: 'w', sessionId: 's' },
          rows: [],
          modelProfileId: null,
          sandboxMode: 'read-only',
          phase: 'idle',
          sessions: [],
          replace: () => undefined,
        }}
      >
        <MessageImageExport anchor={ANCHOR} onClose={() => undefined} />
      </TaskSessionContext.Provider>
    </TaskRuntimeProvider>,
  );
}

const answer = () => document.querySelector('[data-export-answer]');
const question = () => document.querySelector('[data-export-question]');

describe('导出对话框的问答结构', () => {
  it('缺省带上对应提问：提问气泡在回答之上，二者在同一张纸里', async () => {
    mount([
      { role: 'user', text: '更早的提问', anchor: { seq: 1 } },
      { role: 'user', text: '对应的提问', anchor: { seq: 3 } },
    ]);
    await waitFor(() => expect(answer()).not.toBeNull());
    expect(question()).not.toBeNull();
    expect(question()!.parentElement).toBe(answer()!.parentElement);
    expect(
      question()!.compareDocumentPosition(answer()!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(question()!.textContent).toContain('对应的提问');
  });

  it('这条回答之前没有提问：只有回答，不画气泡', async () => {
    mount([]);
    await waitFor(() => expect(answer()).not.toBeNull());
    expect(question()).toBeNull();
  });
});

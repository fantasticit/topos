import {
  ConversationHeaderProvider,
  useConversationHeader,
} from '@/features/conversation/ui/conversation-header-context.js';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import { TaskSessionProvider } from '@/features/conversation/ui/tasks/TaskSession.js';
import { TaskHeaderTools } from '@/features/conversation/ui/tasks/TaskManagement.js';
import { TaskManagementDialog } from '@/features/conversation/ui/tasks/TaskManagementDialog.js';
import { MessageHistoryActions } from '@/features/conversation/ui/transcript/MessageHistoryActions.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
afterEach(cleanup);
const ref = { workspaceId: 'w', sessionId: 's' };
const rows: GuiRow[] = [
  { id: 'u', role: 'user', text: '检查交付', seq: 1, kind: 'text', frozen: true },
  { id: 'a', role: 'assistant', text: '检查完成', seq: 2, kind: 'text', frozen: true },
];
function harness(
  children: ReactNode,
  respond: (method: string, params?: Record<string, unknown>) => unknown,
) {
  const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'task.view-preferences.get') {
      return {
        revision: 0,
        value: {
          style: 'list',
          sortBy: 'activity',
          groupBy: 'workspace',
          fields: ['time'],
          filters: { tagIds: [] },
        },
      };
    }
    if (method === 'navigation.preferences.get') {
      return { revision: 0, value: { orderedContributionRefs: [], hiddenContributionRefs: [] } };
    }
    return respond(method, params);
  });
  const bridge = {
    call,
    subscribe: () => () => {},
    closed: new Promise<void>(() => {}),
    attach: vi.fn(),
    close: vi.fn(),
  } satisfies HostBridge;
  const replace = vi.fn();
  render(
    <TaskRuntimeProvider
      bridge={bridge}
      workspaceId="w"
      workspaces={[{ id: 'w', name: '交付工作区' }]}
      refresh={async () => undefined}
      open={() => undefined}
      create={async () => undefined}
      select={async () => undefined}
      prefill={() => undefined}
      configureModel={() => undefined}
      modelReady
    >
      <TaskSessionProvider
        ref={ref}
        rows={rows}
        sessions={[]}
        modelProfileId="model"
        sandboxMode="read-only"
        phase="idle"
        replace={replace}
      >
        {children}
      </TaskSessionProvider>
    </TaskRuntimeProvider>,
  );
  return { call, replace };
}
it('任务通知从真实入口按组织版本保存，失败保留原状态', async () => {
  let muted = false;
  const { call } = harness(
    <TaskManagementDialog kind="controls" onClose={() => {}} />,
    (method, params) => {
      if (method === 'task.organize.get') {
        return { revision: 4, notificationsMuted: muted };
      }
      if (method === 'task.organize.patch') {
        muted = true;
        expect(params).toMatchObject({
          ...ref,
          expectedRevision: 4,
          patch: { notificationsMuted: true },
        });
        return { revision: 5, notificationsMuted: true };
      }
      return {};
    },
  );
  const control = await screen.findByRole('switch', { name: '当前任务通知' });
  await waitFor(() => expect(control.getAttribute('aria-checked')).toBe('true'));
  fireEvent.click(control);
  await waitFor(() => expect(control.getAttribute('aria-checked')).toBe('false'));
  expect(call.mock.calls.filter(([method]) => method === 'task.organize.patch')).toHaveLength(1);
});
it('回答删除经过预览和确认，再读取权威快照替换当前转录', async () => {
  const anchor = { seq: 45, messageId: 'log-45', historyRevision: 90 };
  const { call, replace } = harness(
    <article data-outline-target="a">
      <MessageHistoryActions role="assistant" />
    </article>,
    (method) => {
      if (method === 'task.history.read') {
        return {
          historyRevision: 90,
          messages: [
            {
              role: 'user',
              text: '检查交付',
              anchor: { seq: 30, messageId: 'log-30', historyRevision: 90 },
            },
            { role: 'assistant', text: '检查完成', anchor },
          ],
        };
      }
      if (method === 'task.history.preview') {
        return {
          previewId: 'p',
          historyRevision: 90,
          removedSeqs: [45],
          filesCapability: 'unavailable',
        };
      }
      if (method === 'task.history.commit') {
        return { operationId: 'o', status: 'committed', historyRevision: 91 };
      }
      if (method === 'task.history.snapshot') {
        return { envelope: { type: 'frames', sessionId: 's', frames: [], replay: true } };
      }
      return {};
    },
  );
  fireEvent.click(screen.getByRole('button', { name: '消息操作' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: /删除这轮回答/ }));
  await waitFor(() =>
    expect(
      call.mock.calls.find(([method]) => method === 'task.history.preview')?.[1],
    ).toMatchObject({ ...ref, anchor, operation: 'delete-message' }),
  );
  fireEvent.click(await screen.findByRole('button', { name: '确认删除' }));
  await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
  expect(call.mock.calls.find(([method]) => method === 'task.history.commit')?.[1]).toMatchObject({
    ...ref,
    previewId: 'p',
    expectedRevision: 90,
  });
});

it('本轮能力只按提供方的作用域与修订保存，不修改全局配置', async () => {
  const { TaskRuntimeControls } =
    await import('@/features/conversation/ui/tasks/TaskRuntimeControls.js');
  let enabled = true;
  const set = vi.fn(async () => {
    enabled = false;
  });
  const port = {
    list: vi.fn(async () => [
      { id: 'control', title: '操作开关', enabled, available: true, revision: 6 },
    ]),
    set,
  };
  render(<TaskRuntimeControls port={port} taskRef={ref} />);
  const control = await screen.findByRole('switch', { name: '操作开关' });
  fireEvent.click(control);
  await waitFor(() =>
    expect(set).toHaveBeenCalledWith(ref, { id: 'control', enabled: false, expectedRevision: 6 }),
  );
  await waitFor(() => expect(control.getAttribute('aria-checked')).toBe('false'));
});

it('编辑历史提交后重发失败仍保留恢复入口，重试沿用操作身份而不二次修订', async () => {
  const { HistoryEditableMessage } =
    await import('@/features/conversation/ui/transcript/HistoryEditor.js');
  const { TaskComposerTools } = await import('@/features/conversation/ui/tasks/TaskManagement.js');
  let committed = false;
  let attempts = 0;
  let operationId = '';
  const { call } = harness(
    <>
      <article data-outline-target="u">
        <HistoryEditableMessage>检查交付</HistoryEditableMessage>
        <MessageHistoryActions role="user" />
      </article>
      <TaskComposerTools />
    </>,
    (method, params) => {
      if (method === 'task.history.read') {
        return {
          historyRevision: committed ? 91 : 90,
          messages: [
            {
              role: 'user',
              text: '检查交付',
              anchor: { seq: 30, messageId: 'log-30', historyRevision: 90 },
            },
            {
              role: 'assistant',
              text: '检查完成',
              anchor: { seq: 45, messageId: 'log-45', historyRevision: 90 },
            },
          ],
        };
      }
      if (method === 'task.history.preview') {
        return {
          previewId: 'p',
          historyRevision: 90,
          removedSeqs: [30, 45],
          filesCapability: 'unavailable',
        };
      }
      if (method === 'task.history.operation') {
        return committed ? { operationId, status: 'committed', historyRevision: 91 } : null;
      }
      if (method === 'task.history.commit') {
        committed = true;
        operationId = params!.requestId as string;
        return { operationId, status: 'committed', historyRevision: 91 };
      }
      if (method === 'task.history.snapshot') {
        return { envelope: { type: 'frames', sessionId: 's', frames: [], replay: true } };
      }
      if (method === 'task.history.resend') {
        attempts++;
        if (attempts === 1) {
          throw new Error('连接已断开');
        }
        return { status: 'accepted' };
      }
      return {};
    },
  );
  fireEvent.click(screen.getByRole('button', { name: '编辑消息' }));
  const input = await screen.findByRole('textbox', { name: '编辑消息' });
  fireEvent.change(input, { target: { value: '核对交付并补充验证' } });
  fireEvent.click(screen.getByRole('button', { name: '修改并重新发送' }));
  await screen.findByRole('alert');
  expect(call.mock.calls.filter(([method]) => method === 'task.history.commit')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '核对并重发' }));
  await waitFor(() =>
    expect(call.mock.calls.filter(([method]) => method === 'task.history.resend')).toHaveLength(2),
  );
  const receipts = call.mock.calls
    .filter(([method]) => method === 'task.history.resend')
    .map(([, params]) => params?.operationId);
  expect(receipts).toEqual([operationId, operationId]);
  expect(call.mock.calls.filter(([method]) => method === 'task.history.commit')).toHaveLength(1);
});

it('任务组合根规范化旧宿主英文语言响应，不让局部翻译切换文档语言', async () => {
  document.documentElement.lang = 'en-US';
  harness(<span />, (method) =>
    method === 'locale.preferences.get'
      ? { revision: 0, requested: 'system', effectiveLocale: 'en' }
      : undefined,
  );
  await waitFor(() => expect(document.documentElement.lang).toBe('zh-CN'));
});

function MergedHeaderMenu() {
  const header = useConversationHeader();
  return (
    <>
      <div ref={header.attachMenu} />
      <TaskHeaderTools />
    </>
  );
}
function HeaderFixture() {
  return (
    <ConversationHeaderProvider>
      <MergedHeaderMenu />
    </ConversationHeaderProvider>
  );
}
it('合并后的顶栏菜单保留当前任务的重命名入口与作用域', async () => {
  const { call } = harness(<HeaderFixture />, (method) => {
    if (method === 'session.metadata') {
      return { revision: 4, title: '当前任务' };
    }
    return {};
  });
  fireEvent.click(await screen.findByRole('menuitem', { name: '重命名' }));
  await waitFor(() => expect(call).toHaveBeenCalledWith('session.metadata', ref));
});
it('合并后的顶栏菜单仍能打开管理操作并读取当前任务', async () => {
  const { call } = harness(<HeaderFixture />, (method) => {
    if (method === 'task.organize.get') {
      return { revision: 4, notificationsMuted: false };
    }
    return {};
  });
  fireEvent.click(await screen.findByRole('menuitem', { name: '通知与任务控制' }));
  await waitFor(() => expect(call).toHaveBeenCalledWith('task.organize.get', ref));
});

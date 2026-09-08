import { expect, it, vi } from 'vitest';
import { composeLibraryTask } from '@/app/composition/compose-library-task';
import { parseMentions } from '@/shared/lib/mention';

it('跨区文件先准备，再创建新会话，引用进入新输入框且不提交模型运行', async () => {
  const calls: [string, unknown][] = [];
  const bridge = {
    attach: vi.fn(),
    subscribe: () => () => undefined,
    close: vi.fn(),
    closed: Promise.resolve(),
    call: vi.fn(async (method: string, params: unknown) => {
      calls.push([method, params]);
      if (method === 'library.attach') {
        return { path: `uploads/file-${calls.length}.md` };
      }
      if (method === 'session.create') {
        return { sessionId: 'new', workspaceId: 'target' };
      }
      throw new Error(method);
    }),
  };
  const dispatch = vi.fn();
  const live = vi.fn();
  const rows = ['a', 'b'].map((id) => ({
    id,
    name: '同名.md',
    workspaceId: id,
    sessionId: 'old',
    kind: 'document',
    status: 'available',
    bytes: 4,
    createdAt: 1,
    mediaType: 'text/plain',
  }));
  await composeLibraryTask(rows, bridge, 'target', dispatch, live);
  expect(calls).toEqual([
    ['library.attach', { id: 'a', workspaceId: 'a', targetWorkspaceId: 'target' }],
    ['library.attach', { id: 'b', workspaceId: 'b', targetWorkspaceId: 'target' }],
    ['session.create', { workspaceId: 'target' }],
  ]);
  expect(dispatch.mock.calls[0]).toEqual([
    { type: 'begin', sessionId: 'new', workspaceId: 'target' },
  ]);
  const action = dispatch.mock.calls[1]![0];
  expect(parseMentions(action.text).map((span) => span.mention.id)).toEqual([
    'uploads/file-1.md',
    'uploads/file-2.md',
  ]);
});

it('创建失败不切离文件页，也不把引用预填到旧任务', async () => {
  const bridge = {
    attach: vi.fn(),
    subscribe: () => () => undefined,
    close: vi.fn(),
    closed: Promise.resolve(),
    call: vi.fn(async (method: string) => {
      if (method === 'library.attach') {
        return { path: 'uploads/a.md' };
      }
      throw new Error('新任务创建失败');
    }),
  };
  const dispatch = vi.fn();
  const live = vi.fn();
  const rows = [
    {
      id: 'a',
      name: 'a.md',
      workspaceId: 'source',
      sessionId: 'old',
      kind: 'document',
      status: 'available',
      bytes: 4,
      createdAt: 1,
      mediaType: 'text/plain',
    },
  ];
  await expect(composeLibraryTask(rows, bridge, 'target', dispatch, live)).rejects.toThrow(
    '新任务创建失败',
  );
  expect(dispatch).not.toHaveBeenCalled();
  expect(live).not.toHaveBeenCalled();
});

it('准备期间离开文件页，迟到的复制结果不创建任务或改写当前草稿', async () => {
  let complete!: (value: unknown) => void;
  const copied = new Promise<unknown>((resolve) => {
    complete = resolve;
  });
  const bridge = {
    attach: vi.fn(),
    subscribe: () => () => undefined,
    close: vi.fn(),
    closed: Promise.resolve(),
    call: vi.fn(() => copied),
  };
  const dispatch = vi.fn();
  const live = vi.fn();
  const controller = new AbortController();
  const rows = [
    {
      id: 'a',
      name: 'a.md',
      workspaceId: 'source',
      sessionId: 'old',
      kind: 'document',
      status: 'available',
      bytes: 4,
      createdAt: 1,
      mediaType: 'text/plain',
    },
  ];
  const pending = composeLibraryTask(rows, bridge, 'target', dispatch, live, controller.signal);
  controller.abort();
  complete({ path: 'uploads/a.md' });
  await expect(pending).rejects.toThrow();
  expect(bridge.call).toHaveBeenCalledTimes(1);
  expect(dispatch).not.toHaveBeenCalled();
  expect(live).not.toHaveBeenCalled();
});

it('创建新任务期间离开，不消费迟到的任务和文件引用', async () => {
  let complete!: (value: unknown) => void;
  let created!: () => void;
  const creating = new Promise<void>((resolve) => {
    created = resolve;
  });
  const session = new Promise<unknown>((resolve) => {
    complete = resolve;
  });
  const bridge = {
    attach: vi.fn(),
    subscribe: () => () => undefined,
    close: vi.fn(),
    closed: Promise.resolve(),
    call: vi.fn(async (method: string) => {
      if (method === 'library.attach') {
        return { path: 'uploads/a.md' };
      }
      created();
      return session;
    }),
  };
  const dispatch = vi.fn();
  const live = vi.fn();
  const controller = new AbortController();
  const rows = [
    {
      id: 'a',
      name: 'a.md',
      workspaceId: 'source',
      sessionId: 'old',
      kind: 'document',
      status: 'available',
      bytes: 4,
      createdAt: 1,
      mediaType: 'text/plain',
    },
  ];
  const pending = composeLibraryTask(rows, bridge, 'target', dispatch, live, controller.signal);
  await creating;
  controller.abort();
  complete({ sessionId: 'new', workspaceId: 'target' });
  await expect(pending).rejects.toThrow();
  expect(dispatch).not.toHaveBeenCalled();
  expect(live).not.toHaveBeenCalled();
});

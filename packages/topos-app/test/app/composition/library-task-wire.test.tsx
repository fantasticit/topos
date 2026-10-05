import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { App } from '@/app/App';
import { initialState } from '@/app/composition/app-state';
import { createFakeHost } from '@/../test/fake-host';

afterEach(cleanup);
it('我的文件入口经 App 创建新任务并在输入框显示两枚可发送的文件引用', async () => {
  const host = createFakeHost();
  const original = host.call.bind(host);
  const rows = ['甲.md', '乙.md'].map((name, i) => ({
    id: String(i),
    name,
    workspaceId: 'main',
    sessionId: 'old',
    kind: 'document',
    status: 'available',
    bytes: 10,
    createdAt: 1,
    mediaType: 'text/markdown',
  }));
  host.call = async (method, params) => {
    const reply = await original(method, params);
    if (method === 'desktop.settings') {
      return { nameSkipped: true };
    }
    if (method === 'model.list') {
      return {
        currentId: 'main-model',
        profiles: [
          {
            id: 'main-model',
            channelId: 'local',
            displayName: '测试模型',
            remoteModelId: 'test',
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: { purpose: 'chat' },
            references: [],
          },
        ],
      };
    }
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    const controlMethod = method === 'plugin.call' ? params?.method : undefined;
    const controlParams =
      method === 'plugin.call' && typeof params?.params === 'object' && params.params !== null
        ? (params.params as Record<string, unknown>)
        : undefined;
    if (controlMethod === 'library.search-all') {
      return rows;
    }
    if (controlMethod === 'library.attach') {
      return { path: `uploads/${controlParams?.id}.md` };
    }
    return reply;
  };
  const user = userEvent.setup();
  render(
    <App bridge={host} initial={{ ...initialState(), route: 'library', workspaceId: 'main' }} />,
  );
  await screen.findByRole('checkbox', { name: '选择文件：甲.md' });
  await user.click(screen.getByRole('button', { name: '全选筛选结果' }));
  await user.click(screen.getByRole('button', { name: '添加到任务' }));
  await waitFor(() =>
    expect(document.querySelector('[data-mention-id="uploads/0.md"]')).not.toBeNull(),
  );
  expect(document.querySelector('[data-mention-id="uploads/1.md"]')).not.toBeNull();
  expect(host.calls.filter((entry) => entry.method === 'session.create')).toHaveLength(1);
  expect(host.calls.filter((entry) => entry.method === 'session.submit')).toHaveLength(0);
});

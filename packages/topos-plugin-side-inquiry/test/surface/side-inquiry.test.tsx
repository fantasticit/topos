// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SideInquiry } from '@/surface/side-inquiry.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
it('只在追问完成后回填原任务草稿，不发起第二次任务提交', async () => {
  const call = vi.fn(async () => ({}));
  const callControl = vi.fn(async (method: string) => {
    if (method === 'inquiry.list') {
      return [];
    }
    if (method === 'inquiry.create') {
      return { id: 'inquiry', state: 'submitted' };
    }
    if (method === 'inquiry.read') {
      return {
        value: { state: 'submitted', sourceText: '来源', question: '问题' },
        outcome: { settled: true, status: 'succeeded', text: '结果' },
      };
    }
    return { targetSessionId: 'parent', text: '结果', draftOnly: true };
  });
  render(
    <SideInquiry
      client={{ call, callControl } as unknown as PluginSurfaceClient}
      workspaceId="workspace"
      workspaceName="研发"
      sessionId="parent"
    />,
  );
  fireEvent.change(screen.getByRole('textbox', { name: '追问来源' }), {
    target: { value: '来源' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: '追问问题' }), {
    target: { value: '问题' },
  });
  fireEvent.click(screen.getByRole('button', { name: '开始追问' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '刷新结果' })).toHaveProperty('disabled', false),
  );
  fireEvent.click(screen.getByRole('button', { name: '刷新结果' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '引用回原任务' })).toHaveProperty('disabled', false),
  );
  fireEvent.click(screen.getByRole('button', { name: '引用回原任务' }));
  await waitFor(() => expect(call).toHaveBeenCalledWith('composer.insertText', { text: '结果' }));
});

import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PluginTranscriptLayout } from '@/PluginTranscriptLayout.js';
import { appUiExtensions } from '@/ui-extensions.js';

afterEach(() => {
  cleanup();
  appUiExtensions.disposeOwner('@topos/plugin-genui');
});

it('真实交互界面侧栏通过关闭按钮和 Escape 退出后均将焦点还给入口', async () => {
  await waitFor(() =>
    expect(
      appUiExtensions.list('transcript.aside').some((item) => item.owner === '@topos/plugin-genui'),
    ).toBe(true),
  );
  const call = vi.fn(async () => ({
    panels: [{ id: 'p', document: { items: [{ type: 'text', content: '结果' }] } }],
  }));
  const services = (owner: string) =>
    owner === '@topos/plugin-genui' ? { control: { call } } : {};
  const view = render(
    <PluginTranscriptLayout input={{ workspaceId: '测试', sessionId: 's' }} services={services}>
      <main />
    </PluginTranscriptLayout>,
  );
  for (const action of ['button', 'escape']) {
    const launcher = await view.findByRole('button', { name: '打开交互界面' });
    await act(async () => fireEvent.click(launcher));
    const close = await view.findByRole('button', { name: '关闭交互界面' });
    expect(document.activeElement).toBe(close);
    await act(async () => {
      if (action === 'button') {
        fireEvent.click(close);
      } else {
        fireEvent.keyDown(close, { key: 'Escape' });
      }
    });
    await waitFor(() =>
      expect(document.activeElement).toBe(view.getByRole('button', { name: '打开交互界面' })),
    );
  }
  expect(call).toHaveBeenCalledOnce();
});

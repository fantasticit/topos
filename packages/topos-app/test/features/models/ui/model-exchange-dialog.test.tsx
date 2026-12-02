import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ModelExchangeDialog } from '@/features/models/ui/ModelExchangeDialog.js';

afterEach(async () => {
  await act(async () => cleanup());
});
const preview = {
  draftId: 'draft',
  expiresAt: Date.now() + 600000,
  defaultRequired: false,
  items: [
    {
      itemId: 'source',
      sourceLabel: '来源甲',
      safeEndpoint: 'http://127.0.0.1:9',
      hasCredential: true,
      action: 'create',
      issues: [],
      profiles: [],
    },
  ],
};
describe('模型交换草稿所有权', () => {
  it('默认模型只列出宿主确认符合资格的候选', async () => {
    const run = vi.fn(async (method: string) =>
      method === 'model.exchange.preview'
        ? {
            ...preview,
            defaultRequired: true,
            items: [
              {
                ...preview.items[0],
                hasCredential: false,
                profiles: [
                  { itemId: 'bad', label: '候选甲', purpose: 'chat', canBeDefault: false },
                  { itemId: 'good', label: '候选乙', purpose: 'chat', canBeDefault: true },
                ],
              },
            ],
          }
        : {},
    );
    render(
      <ModelExchangeDialog
        kind="link"
        run={run}
        onClose={() => undefined}
        onImported={() => undefined}
      />,
    );
    fireEvent.change(screen.getByLabelText('配置链接'), {
      target: { value: 'topos://provider/import?v=1&data=abc' },
    });
    await userEvent.setup().click(screen.getByRole('button', { name: '读取并预览' }));
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: '默认对话模型' }));
    expect(document.querySelector('.ant-select-item-option[title="候选甲"]')).toBeNull();
    await user.click(document.querySelector('.ant-select-item-option[title="候选乙"]')!);
    await user.click(screen.getByRole('button', { name: '确认导入' }));
    await waitFor(() =>
      expect(run).toHaveBeenCalledWith(
        'model.exchange.confirm',
        expect.objectContaining({ defaultProfileRef: 'good' }),
      ),
    );
  });
  it('关闭后迟到的预览被取消，不留下可确认草稿', async () => {
    let resolve!: (value: unknown) => void;
    const pending = new Promise((done) => {
      resolve = done;
    });
    const run = vi.fn((method: string) =>
      method === 'model.exchange.preview' ? pending : Promise.resolve({}),
    );
    const view = render(
      <ModelExchangeDialog
        kind="link"
        run={run}
        onClose={() => undefined}
        onImported={() => undefined}
      />,
    );
    fireEvent.change(screen.getByLabelText('配置链接'), {
      target: { value: 'topos://provider/import?v=1&data=abc' },
    });
    await userEvent.setup().click(screen.getByRole('button', { name: '读取并预览' }));
    view.unmount();
    await act(async () => resolve(preview));
    await waitFor(() =>
      expect(run).toHaveBeenCalledWith('model.exchange.cancel', { draftId: 'draft' }),
    );
    expect(run.mock.calls.some(([method]) => method === 'model.exchange.confirm')).toBe(false);
  });
  it('含凭据的预览需明确确认，确认失败不关闭', async () => {
    const onClose = vi.fn();
    const run = vi.fn(async (method: string) => {
      if (method === 'model.exchange.preview') {
        return preview;
      }
      if (method === 'model.exchange.confirm') {
        throw new Error('conflict');
      }
      return {};
    });
    render(
      <ModelExchangeDialog kind="link" run={run} onClose={onClose} onImported={() => undefined} />,
    );
    const user = userEvent.setup();
    fireEvent.change(screen.getByLabelText('配置链接'), {
      target: { value: 'topos://provider/import?v=1&data=abc' },
    });
    await user.click(screen.getByRole('button', { name: '读取并预览' }));
    const confirm = screen.getByRole('button', { name: '确认导入' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByLabelText('我确认将所选配置的认证凭据保存到本机'));
    await user.click(confirm);
    await waitFor(() =>
      expect(run).toHaveBeenCalledWith(
        'model.exchange.confirm',
        expect.objectContaining({ includeCredentials: true, selectedChannelRefs: ['source'] }),
      ),
    );
    expect(onClose).not.toHaveBeenCalled();
  });
});

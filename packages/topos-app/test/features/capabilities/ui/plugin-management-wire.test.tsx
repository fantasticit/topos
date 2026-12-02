import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PluginSourceDialog } from '@/features/capabilities/ui/PluginDraftDialogs.js';
import { PluginDraftList } from '@/features/capabilities/ui/PluginDraftList.js';
import { PluginInstallDialog } from '@/features/capabilities/ui/PluginInstallDialog.js';
import { FolderPickerProvider } from '@/shared/ui/FolderPickerProvider.js';

afterEach(cleanup);

const candidate = {
  candidateId: 'local-candidate',
  generation: 1,
  confirmationToken: 'local-token',
  pluginId: 'fixture-extension',
  title: '扩展',
  version: '1.0.0',
  digest: 'sha256:abc',
  canInstall: true,
  defaultEnabled: true,
  dependencies: [],
  declarations: { tools: 0, controls: 0, surfaces: [] },
  issues: [],
  optionalIssues: [],
};

describe('插件界面真实调用链', () => {
  it('来源须经预览；保存冲突回读版本且保留输入再提交', async () => {
    let revision = 1;
    let fail = true;
    const call = vi.fn(async (method: string) => {
      if (method.endsWith('.list')) {
        return { schemaVersion: 1, revision, items: [] };
      }
      if (method.endsWith('.preview')) {
        return {
          locator: 'https://localhost/catalog',
          displayName: 'localhost',
          connection: 'not-connected',
        };
      }
      if (fail) {
        fail = false;
        revision = 2;
        throw new Error('PLUGIN_DRAFT_CONFLICT');
      }
      return { schemaVersion: 1, revision: 3, items: [] };
    });
    const closed = vi.fn();
    render(
      <PluginDraftList
        bridge={{ call }}
        kind="sources"
        create={1}
        onCreated={closed}
        candidate={undefined}
        onCandidate={vi.fn()}
        query=""
      />,
    );
    const input = await screen.findByLabelText('来源链接');
    fireEvent.change(input, { target: { value: 'https://localhost/catalog' } });
    fireEvent.click(screen.getByRole('button', { name: '预览来源' }));
    await screen.findByLabelText('来源名称');
    fireEvent.change(screen.getByLabelText('来源名称'), { target: { value: '自建来源' } });
    fireEvent.click(screen.getByRole('button', { name: '保存来源草稿' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'plugin.sources.save',
        expect.objectContaining({ expectedRevision: 1 }),
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '保存来源草稿' }).hasAttribute('disabled')).toBe(
        false,
      ),
    );
    expect(closed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '保存来源草稿' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'plugin.sources.save',
        expect.objectContaining({
          expectedRevision: 2,
          displayName: '自建来源',
          locator: 'https://localhost/catalog',
        }),
      ),
    );
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
  });

  it('地址编辑后旧预览不能用于保存', async () => {
    let resolve!: (value: unknown) => void;
    const call = vi.fn(
      async () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    render(
      <PluginSourceDialog
        bridge={{ call }}
        draft={undefined}
        revision={0}
        onClose={vi.fn()}
        onSaved={async () => undefined}
      />,
    );
    fireEvent.change(screen.getByLabelText('来源链接'), {
      target: { value: 'https://localhost/old' },
    });
    fireEvent.click(screen.getByRole('button', { name: '预览来源' }));
    fireEvent.change(screen.getByLabelText('来源链接'), {
      target: { value: 'https://localhost/new' },
    });
    await act(async () => resolve({ locator: 'https://localhost/old', displayName: 'localhost' }));
    expect(screen.getByRole('button', { name: '保存来源草稿' }).hasAttribute('disabled')).toBe(
      true,
    );
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('本地选择检查后确认才提交，结果显示到用户主动关闭', async () => {
    const call = vi.fn(async (method: string) =>
      method.endsWith('.inspect')
        ? candidate
        : {
            operationId: 'local-candidate',
            pluginId: 'fixture-extension',
            phase: 'committed',
            title: '扩展',
            version: '1.0.0',
            digest: 'sha256:abc',
          },
    );
    const close = vi.fn();
    const changed = vi.fn();
    render(
      <FolderPickerProvider pick={undefined} pickWithError={async () => '/tmp/local-plugin'}>
        <PluginInstallDialog bridge={{ call }} onClose={close} onChanged={changed} />
      </FolderPickerProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '选择插件目录' }));
    const confirm = await screen.findByRole('button', { name: '确认安装' });
    expect(call).toHaveBeenCalledTimes(1);
    fireEvent.click(confirm);
    await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith('plugin.install.confirm', {
      candidateId: 'local-candidate',
      generation: 1,
      confirmationToken: 'local-token',
    });
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: /完\s*成/ }));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  });
});

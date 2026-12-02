import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LocalPluginCatalog } from '@/features/capabilities/ui/LocalPluginCatalog.js';
import { PluginInstallDialog } from '@/features/capabilities/ui/PluginInstallDialog.js';
import type { PluginInstallPreview } from '@/features/capabilities/model/plugin-management.js';
afterEach(cleanup);
it('本机目录检查后确认冻结候选，不把路径直接提交为安装', async () => {
  const preview = {
    candidateId: 'candidate',
    generation: 7,
    confirmationToken: 'confirmation',
    pluginId: 'fixture-extension',
    title: '扩展',
    version: '1.0.0',
    digest: 'a',
    canInstall: true,
    defaultEnabled: false,
    dependencies: [],
    declarations: { tools: 0, controls: 0, surfaces: [] },
    issues: [],
    optionalIssues: [],
  };
  const call = vi.fn(async (method: string) => {
    if (method === 'plugin.catalog.inspect') {
      return { catalogId: 'catalog', entries: [{ id: 'entry', label: '扩展', sha256: 'a' }] };
    }
    if (method === 'plugin.catalog.preview-install') {
      return preview;
    }
    return { operationId: 'candidate', phase: 'committed' };
  });
  function Harness() {
    const [candidate, setCandidate] = useState<PluginInstallPreview>();
    return (
      <>
        <LocalPluginCatalog bridge={{ call }} onPreview={setCandidate} />
        {candidate ? (
          <PluginInstallDialog
            bridge={{ call }}
            initialPreview={candidate}
            onClose={() => undefined}
            onChanged={() => undefined}
          />
        ) : null}
      </>
    );
  }
  render(<Harness />);
  fireEvent.change(screen.getByLabelText('本机目录路径'), { target: { value: '/tmp/releases' } });
  fireEvent.click(screen.getByRole('button', { name: '读取目录' }));
  fireEvent.click(await screen.findByRole('button', { name: '检查安装' }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('plugin.catalog.preview-install', {
      catalogId: 'catalog',
      entryId: 'entry',
    }),
  );
  expect(call.mock.calls.some(([method]) => method === 'plugin.install.confirm')).toBe(false);
  fireEvent.click(await screen.findByRole('button', { name: '确认安装' }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('plugin.install.confirm', {
      candidateId: 'candidate',
      generation: 7,
      confirmationToken: 'confirmation',
    }),
  );
});

vi.mock('@/features/capabilities/ui/PluginDraftList.js', () => ({
  PluginDraftList: (props: { onCandidate: (value: PluginInstallPreview) => void }) => (
    <button
      onClick={() =>
        props.onCandidate({
          candidateId: 'publish-candidate',
          generation: 2,
          confirmationToken: 'publish-token',
          pluginId: 'fixture-extension',
          title: '扩展',
          version: '1.0.0',
          digest: 'a',
          canInstall: true,
          defaultEnabled: false,
          dependencies: [],
          declarations: { tools: 0, controls: 0, surfaces: [] },
          issues: [],
          optionalIssues: [],
        })
      }
    >
      设置发布检查
    </button>
  ),
}));
it('打开本机安装不能继承发布草稿的候选身份', async () => {
  const { PluginCollectionPage } =
    await import('@/features/capabilities/ui/PluginCollectionPage.js');
  const call = vi.fn<(method: string) => Promise<unknown>>(async () => []);
  render(
    <PluginCollectionPage
      bridge={{ call }}
      catalog={[]}
      capabilities={[]}
      onConfigure={undefined}
      onSetEnabled={undefined}
      read={undefined}
      onRetryCommands={undefined}
      rejections={new Map()}
      orphans={[]}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /添加插件/ }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '发布草稿' }));
  fireEvent.click(await screen.findByRole('button', { name: '设置发布检查' }));
  fireEvent.click(screen.getByRole('button', { name: /添加插件/ }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '从本机包或目录安装' }));
  await screen.findByLabelText('插件目录或 ZIP 包路径');
  expect(screen.queryByRole('button', { name: '确认安装' })).toBeNull();
  expect(call.mock.calls.some(([method]) => method === 'plugin.install.confirm')).toBe(false);
});

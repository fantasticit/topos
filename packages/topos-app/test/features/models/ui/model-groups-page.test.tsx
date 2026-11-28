import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ModelGroupsPage } from '@/features/models/ui/ModelGroupsPage.js';
import { ModelSettingsProvider } from '@/features/models/application/model-settings-context.js';

afterEach(cleanup);
describe('模型组设置接线', () => {
  it('新建以当前 revision 提交，失败保留输入，成功刷新真实列表', async () => {
    let fail = true;
    const run = vi.fn(async (method: string) => {
      if (method === 'model.presentation.get') {
        return {
          revision: 4,
          groups: [],
          sourceOrder: [],
          hiddenProfileIds: [],
          grouping: 'provider',
        };
      }
      if (method === 'model.group.history') {
        return { decisions: [] };
      }
      if (method === 'model.group.upsert' && fail) {
        throw new Error('conflict');
      }
      return {};
    });
    render(
      <ModelSettingsProvider
        value={{ run, models: [{ id: 'profile' } as never], channels: [], currentModelId: null }}
      >
        <ModelGroupsPage
          tab="model-groups"
          section={undefined}
          visible
          navigate={() => undefined}
          setDirty={() => undefined}
        />
      </ModelSettingsProvider>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: '新建模型组' }));
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '测试组' } });
    await user.click(screen.getByRole('button', { name: /保\s*存/ }));
    await waitFor(() =>
      expect(run).toHaveBeenCalledWith(
        'model.group.upsert',
        expect.objectContaining({
          expectedRevision: 4,
          group: expect.objectContaining({ name: '测试组', strategy: 'order', members: [] }),
        }),
      ),
    );
    expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('测试组');
    fail = false;
    await user.click(screen.getByRole('button', { name: /保\s*存/ }));
    await waitFor(() => expect(screen.queryByLabelText('名称')).toBeNull());
    expect(
      run.mock.calls.filter(([method]) => method === 'model.presentation.get').length,
    ).toBeGreaterThan(1);
  });
});

it('没有可用模型时不能创建模型组或发起写入', async () => {
  const run = vi.fn(async (_method: string, _params: Record<string, unknown>) => ({
    revision: 1,
    groups: [],
    decisions: [],
    sourceOrder: [],
    hiddenProfileIds: [],
    grouping: 'provider',
  }));
  const { getByRole, queryByLabelText, queryByText } = render(
    <ModelSettingsProvider value={{ run, models: [], channels: [], currentModelId: null }}>
      <ModelGroupsPage
        tab="model-groups"
        section={undefined}
        visible
        navigate={vi.fn()}
        setDirty={vi.fn()}
      />
    </ModelSettingsProvider>,
  );
  await waitFor(() => expect(run).toHaveBeenCalledWith('model.presentation.get', {}));
  await waitFor(() => expect(queryByText('正在读取模型组…')).toBeNull());
  const create = getByRole('button', { name: '新建模型组' });
  expect(create.hasAttribute('disabled')).toBe(true);
  fireEvent.click(create);
  expect(queryByLabelText('名称')).toBeNull();
  expect(run.mock.calls.some(([method]) => method === 'model.group.upsert')).toBe(false);
});

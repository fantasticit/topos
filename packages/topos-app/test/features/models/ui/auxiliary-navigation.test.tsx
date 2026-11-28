import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppSettings } from '@/app/composition/AppSettings.js';
import { settingsTargetOf, settingsSearchSection } from '@/app/composition/settings-target.js';
import { MODEL_SETTINGS_PAGES } from '@/features/models/ui/model-settings-pages.js';

afterEach(cleanup);
const run = vi.fn(async (method: string) => {
  if (method === 'model.presentation.get') {
    return { revision: 1, grouping: 'provider', groups: [], sourceOrder: [], hiddenProfileIds: [] };
  }
  if (method === 'auxiliary.route.get') {
    return { revision: 0, value: { enabled: false, profileIds: [] } };
  }
  if (method === 'model.auxiliary.list') {
    return { purposes: [] };
  }
  if (method === 'model.favorites.list') {
    return { revision: 0, items: [] };
  }
  return [];
});
it('辅助模型是模型组之后的独立顶层注册页，供应商页不挂载模型偏好', async () => {
  const ids = MODEL_SETTINGS_PAGES.map((page) => page.id);
  expect(ids.indexOf('auxiliary')).toBe(ids.indexOf('model-groups') + 1);
  const view = render(<AppSettings initialPane="model" onModelAction={run} dispatch={vi.fn()} />);
  await waitFor(() =>
    expect(view.container.querySelector('[data-settings-pane="auxiliary"]')).not.toBeNull(),
  );
  const navIds = [...view.container.querySelectorAll('[data-settings-pane]')].map((node) =>
    node.getAttribute('data-settings-pane'),
  );
  expect(navIds.indexOf('auxiliary')).toBe(navIds.indexOf('model-groups') + 1);
  expect(view.container.querySelector('[data-settings-section="title-generation"]')).toBeNull();
  expect(view.container.querySelector('section[aria-label="模型偏好"]')).toBeNull();
});
it.each([
  ['任务标题', 'title-generation'],
  ['下一步推荐', 'prompt-recommendation'],
])('搜索 %s 导航并聚焦对应卡片', async (query, section) => {
  const view = render(<AppSettings initialPane="model" onModelAction={run} dispatch={vi.fn()} />);
  fireEvent.change(view.getByRole('searchbox', { name: '搜索设置' }), { target: { value: query } });
  fireEvent.click(view.container.querySelector('[data-settings-pane="auxiliary"]')!);
  await waitFor(() =>
    expect(document.activeElement?.getAttribute('data-settings-section')).toBe(section),
  );
});
it('旧深链迁入独立页并保持用途定位', () => {
  expect(settingsTargetOf('auxiliary')).toEqual({ tab: 'auxiliary' });
  expect(settingsTargetOf('model', 'auxiliary')).toEqual({ tab: 'auxiliary' });
  expect(settingsTargetOf('model', 'favorites')).toEqual({
    tab: 'auxiliary',
    section: 'favorites',
  });
  expect(settingsTargetOf('model', 'title-generation')).toEqual({
    tab: 'auxiliary',
    section: 'title-generation',
  });
  expect(settingsSearchSection('auxiliary', '下一步推荐')).toBe('prompt-recommendation');
});

it.each(['title-generation', 'favorites'])(
  '旧供应商深链从真实入口切换页面并聚焦 %s',
  async (section) => {
    const view = render(
      <AppSettings
        initialPane="model"
        initialSection={section}
        onModelAction={run}
        dispatch={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect(
        view.container
          .querySelector('[data-settings-pane="auxiliary"]')
          ?.getAttribute('aria-current'),
      ).toBe('page'),
    );
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('data-settings-section')).toBe(section),
    );
    if (section === 'favorites') {
      const target = view.container.querySelector<HTMLElement>(
        '[data-settings-section="favorites"]',
      )!;
      const picker = await within(target).findByLabelText('选择模型');
      expect(picker.hasAttribute('disabled')).toBe(true);
      const add = within(target).getByRole('button', { name: /收\s*藏/ });
      expect(add.hasAttribute('disabled')).toBe(true);
      fireEvent.click(add);
      expect(run.mock.calls.some(([method]) => method === 'model.favorites.save')).toBe(false);
    }
  },
);

it('无模型的收藏深链仍读取已有收藏，禁用编辑与移除', async () => {
  const read = vi.fn(async (method: string) =>
    method === 'model.favorites.list'
      ? {
          revision: 3,
          items: [
            {
              profileId: 'saved',
              sourceKey: 'source',
              modelId: 'saved-model',
              parameters: {},
              availability: 'missing',
            },
          ],
        }
      : run(method),
  );
  const view = render(
    <AppSettings
      initialPane="model"
      initialSection="favorites"
      onModelAction={read}
      dispatch={vi.fn()}
    />,
  );
  const remove = await view.findByRole('button', { name: /移\s*除/ });
  const target = view.container.querySelector<HTMLElement>('[data-settings-section="favorites"]')!;
  expect(document.activeElement).toBe(target);
  expect(remove.hasAttribute('disabled')).toBe(true);
  expect(
    within(target)
      .getByRole('button', { name: /参\s*数/ })
      .hasAttribute('disabled'),
  ).toBe(true);
  fireEvent.click(remove);
  expect(read.mock.calls.some(([method]) => method === 'model.favorites.save')).toBe(false);
});

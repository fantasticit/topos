// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PluginFeedback, PluginFeedbackLayer } from '@/app/composition/PluginFeedback.js';

import { pluginCatalogRowsOf } from '@/features/capabilities/data/plugin-catalog.js';

const { active } = vi.hoisted(() => ({ active: vi.fn() }));
vi.mock('@/app/routing/PluginSurfaceHost.js', () => ({
  PluginSurfaceHost: (props: { active: boolean; surface: { id: string } }) => {
    active(props.surface.id, props.active);
    return null;
  },
  DisabledRouteState: () => null,
}));
vi.mock('@/app/composition/lazy-routes.js', () => ({ LazyPluginsPane: () => null }));
afterEach(() => {
  cleanup();
  active.mockClear();
});

it('运行期反馈层跨会话更新时保留未保存输入', () => {
  const props = { catalog: [], onOpenRoute: vi.fn() };
  const view = render(
    <PluginFeedbackLayer {...props}>
      <input aria-label="草稿" defaultValue="未保存" />
    </PluginFeedbackLayer>,
  );
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: '输入草稿' } });
  view.rerender(
    <PluginFeedbackLayer {...props} conversation={{ sessionId: 'next', title: '', pulse: 0 }}>
      <input aria-label="草稿" defaultValue="已更新" />
    </PluginFeedbackLayer>,
  );
  expect(screen.getByRole('textbox')).toBe(input);
  expect((input as HTMLInputElement).value).toBe('输入草稿');
});

it('通用反馈跨路由保持活动，停用插件后撤回，不依赖具体插件名称', () => {
  const catalog = pluginCatalogRowsOf([
    {
      id: '@fixture/feedback',
      version: '1.0.0',
      digest: 'sha256:fixture',
      source: 'bundled',
      state: 'active',
      capability: { title: '反馈', description: '测试', icon: null },
      surfaces: [
        {
          id: 'fixture-feedback',
          title: '反馈',
          icon: 'bell',
          slot: 'app-feedback',
          layout: 'inline',
          lifecycle: 'runtime',
        },
      ],
    },
  ]);
  const props = { catalog, onOpenRoute: vi.fn() };
  const view = render(<PluginFeedback {...props} />);
  expect(active).toHaveBeenLastCalledWith('fixture-feedback', true);
  active.mockClear();
  view.rerender(<PluginFeedback {...props} />);
  expect(active).toHaveBeenLastCalledWith('fixture-feedback', true);
  active.mockClear();
  view.rerender(<PluginFeedback {...props} catalog={[]} />);
  expect(active).not.toHaveBeenCalled();
});

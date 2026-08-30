import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { UiServices } from '@topos/ui-extension';
import { DormantSkills } from '@/ui/DormantSkills.js';

afterEach(cleanup);
function services(openOwner = vi.fn()): UiServices {
  return {
    control: { call: vi.fn(async () => ({ count: 2, names: ['bundle/a', 'bundle/b'] })) },
    catalog: {
      workspaces: async () => [],
      models: async () => [],
      capabilities: async () => [],
      query: async () => [
        { owner: '@external/provider', items: { cards: [{ skills: ['bundle/a'] }] } },
      ],
    },
    navigation: { openOwner, openRoute: vi.fn(), openSettings: vi.fn(), compose: vi.fn() },
  };
}
it('计数来自技能控制面，导航使用目录返回的外部owner', async () => {
  const service = services();
  render(<DormantSkills services={service} workspaceId="w" />);
  await waitFor(() => expect(document.querySelector('[data-dormant-skills="2"]')).not.toBeNull());
  fireEvent.click(document.querySelector('[data-dormant-skills-open]')!);
  expect(service.navigation?.openOwner).toHaveBeenCalledWith('@external/provider');
  expect(service.control?.call).toHaveBeenCalledWith('@topos/plugin-skill.dormant', {
    workspaceId: 'w',
  });
});
it('提供者已卸载或没有管理页时错误可见', async () => {
  const service = services(
    vi.fn(() => {
      throw new Error('unavailable');
    }),
  );
  render(<DormantSkills services={service} workspaceId="w" />);
  await waitFor(() => expect(document.querySelector('[data-dormant-skills-open]')).not.toBeNull());
  fireEvent.click(document.querySelector('[data-dormant-skills-open]')!);
  expect(document.querySelector('[data-dormant-error]')).not.toBeNull();
});
it('空目录不会伪造提供者，仍显示权威数量并报告无法跳转', async () => {
  const service = services();
  service.catalog!.query = async () => [];
  render(<DormantSkills services={service} workspaceId="" />);
  await waitFor(() => expect(document.querySelector('[data-dormant-skills="2"]')).not.toBeNull());
  fireEvent.click(document.querySelector('[data-dormant-skills-open]')!);
  expect(service.navigation?.openOwner).not.toHaveBeenCalled();
  expect(document.querySelector('[data-dormant-error]')).not.toBeNull();
});

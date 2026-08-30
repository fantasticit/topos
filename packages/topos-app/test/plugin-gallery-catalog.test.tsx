import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ExpertGrid } from '@topos/plugin-subagent/ui';
import { SkillCatalog } from '@topos/plugin-skill/ui';
import { WorkflowGrid } from '@topos/plugin-workflow/ui';

afterEach(cleanup);

it.each([
  ['expert', ExpertGrid],
  ['skill', SkillCatalog],
  ['workflow', WorkflowGrid],
] as const)('%s 公开目录保留卡片、描述和键盘打开行为', (kind, Component) => {
  const onOpen = vi.fn();
  const { container } = render(
    <Component
      items={[{ name: 'catalog-entry', description: 'catalog-description' }]}
      onOpen={onOpen}
    />,
  );
  const card = container.querySelector(`[data-connector-kind="${kind}"]`);
  expect(card?.getAttribute('data-asset-id')).toBe('catalog-entry');
  expect(card?.getAttribute('data-asset-description')).toBe('catalog-description');
  fireEvent.keyDown(card as HTMLElement, { key: 'Enter' });
  expect(onOpen).toHaveBeenCalledWith('catalog-entry');
});

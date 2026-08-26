import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { ConnectorsPane } from '@/AppPanes.js';

afterEach(cleanup);

it('可删除技能经过二次确认才交给宿主，内置技能没有删除入口', async () => {
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  const onRemoveAsset = vi.fn(async () => true);
  render(
    <ConnectorsPane
      skills={[{ name: 'mapping', removable: true, origin: 'user' }, { name: 'research' }]}
      onRemoveAsset={onRemoveAsset}
    />,
  );
  await user.click(document.querySelector('[data-tab="skills"]') as HTMLElement);

  expect(document.querySelector('[data-asset-remove="research"]')).toBeNull();
  await user.click(document.querySelector('[data-asset-remove="mapping"]') as HTMLElement);
  expect(onRemoveAsset).not.toHaveBeenCalled();

  await user.click(document.querySelector('[data-asset-remove-confirm="mapping"]') as HTMLElement);
  expect(onRemoveAsset).toHaveBeenCalledWith('skill', 'mapping');
});

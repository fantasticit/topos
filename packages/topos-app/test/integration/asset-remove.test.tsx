import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { ConnectorsPane } from '@/app/composition/AppPanes.js';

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

it('键盘打开删除确认后聚焦取消，按 Escape 返回删除入口', async () => {
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  render(
    <ConnectorsPane
      skills={[{ name: 'mapping', removable: true, origin: 'user' }]}
      onRemoveAsset={async () => true}
    />,
  );

  const trigger = document.querySelector('[data-asset-remove="mapping"]') as HTMLElement;
  trigger.focus();
  await user.keyboard('{Enter}');

  expect(document.activeElement).toBe(
    document.querySelector('[data-asset-remove-cancel="mapping"]'),
  );
  await user.keyboard('{Escape}');

  await waitFor(() => {
    expect(document.querySelector('[data-asset-remove-confirm="mapping"]')).toBeNull();
  });
  expect(document.activeElement).toBe(document.querySelector('[data-asset-remove="mapping"]'));
});

it('删除失败时保留确认，并提供可重试的错误反馈', async () => {
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  render(
    <ConnectorsPane
      skills={[{ name: 'mapping', removable: true, origin: 'user' }]}
      onRemoveAsset={async () => false}
    />,
  );

  await user.click(document.querySelector('[data-asset-remove="mapping"]') as HTMLElement);
  await user.click(document.querySelector('[data-asset-remove-confirm="mapping"]') as HTMLElement);

  await waitFor(() => {
    expect(document.querySelector('[data-asset-remove-error="mapping"]')).not.toBeNull();
  });
  expect(document.querySelector('[data-asset-remove-confirm="mapping"]')).not.toBeNull();
});

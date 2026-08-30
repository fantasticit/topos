import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { SkillPane } from '@/ui/SkillPane.js';
import type { SkillEntry } from '@/ui/skill-controller.js';

afterEach(cleanup);

it('可删除技能经过二次确认才交给宿主，内置技能没有删除入口', async () => {
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  const onRemoveAsset = vi.fn(async () => true);
  render(
    <Pane
      skills={[{ name: 'mapping', removable: true, origin: 'user' }, { name: 'research' }]}
      onRemoveAsset={onRemoveAsset}
    />,
  );
  await waitFor(() =>
    expect(document.querySelector('[data-asset-remove="mapping"]')).not.toBeNull(),
  );

  expect(document.querySelector('[data-asset-remove="research"]')).toBeNull();
  await waitFor(() =>
    expect(document.querySelector('[data-asset-remove="mapping"]')).not.toBeNull(),
  );
  await user.click(document.querySelector('[data-asset-remove="mapping"]') as HTMLElement);
  expect(onRemoveAsset).not.toHaveBeenCalled();

  await waitFor(() =>
    expect(document.querySelector('[data-asset-remove-confirm="mapping"]')).not.toBeNull(),
  );
  await user.click(document.querySelector('[data-asset-remove-confirm="mapping"]') as HTMLElement);
  expect(onRemoveAsset).toHaveBeenCalledWith('skill', 'mapping');
});

it('键盘打开删除确认后聚焦取消，按 Escape 返回删除入口', async () => {
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  render(
    <Pane
      skills={[{ name: 'mapping', removable: true, origin: 'user' }]}
      onRemoveAsset={async () => true}
    />,
  );

  await waitFor(() =>
    expect(document.querySelector('[data-asset-remove="mapping"]')).not.toBeNull(),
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
  const remove = vi.fn(async () => false);
  render(
    <Pane skills={[{ name: 'mapping', removable: true, origin: 'user' }]} onRemoveAsset={remove} />,
  );
  await waitFor(() =>
    expect(document.querySelector('[data-asset-remove="mapping"]')).not.toBeNull(),
  );

  await user.click(document.querySelector('[data-asset-remove="mapping"]') as HTMLElement);
  await waitFor(() =>
    expect(document.querySelector('[data-asset-remove-confirm="mapping"]')).not.toBeNull(),
  );
  await user.click(document.querySelector('[data-asset-remove-confirm="mapping"]') as HTMLElement);

  expect(remove).toHaveBeenCalledWith('skill', 'mapping');
  await waitFor(() => {
    expect(document.querySelector('[data-asset-remove-error="mapping"]')).not.toBeNull();
  });
  expect(document.querySelector('[data-asset-remove-confirm="mapping"]')).not.toBeNull();
});

function Pane(props: {
  readonly skills: readonly SkillEntry[];
  readonly onRemoveAsset: (kind: string, name: string) => Promise<boolean>;
}) {
  return (
    <SkillPane
      workspaceId="w1"
      services={{
        control: {
          async call(method, params) {
            if (method.endsWith('.list')) {
              return props.skills;
            }
            if (method.endsWith('.remove')) {
              const removed = await props.onRemoveAsset('skill', String(params?.name));
              if (!removed) {
                throw new Error('删除失败');
              }
            }
            return undefined;
          },
        },
      }}
    />
  );
}

import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { createUiExtensionRegistry, type UiMountHandle } from '@topos/ui-extension';
import { activateUi, owner } from '@/ui/index.js';

describe('工作项界面接线', () => {
  it('真实注册投影和分组卡片，同root更新不丢用户折叠状态', async () => {
    const registry = createUiExtensionRegistry();
    const release = await registry.activate(owner, activateUi);
    const contribution = registry.keyed('transcript.row', 'work.delta')!;
    const changes = contribution.project!(
      { type: 'work.delta', added: [{ id: 'a', title: 'A', status: 'pending' }] },
      { seq: 1, ownedRows: [] },
    );
    const rows = changes.flatMap((change) =>
      change.op === 'remove' ? [] : [{ extensionData: change.row.payload }],
    );
    const container = document.createElement('div');
    let handle: UiMountHandle<unknown> | undefined;
    await act(async () => {
      handle = contribution.mount(
        container,
        { rows },
        { owner, services: {}, onDispose: () => undefined },
      ) as UiMountHandle<unknown>;
    });
    expect(container.querySelectorAll('[data-task]')).toHaveLength(1);
    await act(async () => {
      (container.querySelector('[data-process-toggle]') as HTMLElement).click();
    });
    expect(container.querySelectorAll('[data-task]')).toHaveLength(0);
    await act(async () => {
      handle?.update({ rows: [...rows, ...rows] });
    });
    expect(container.querySelector('[data-task-list="2"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-task]')).toHaveLength(0);
    await act(async () => {
      handle?.dispose();
    });
    release();
    expect(registry.keyed('transcript.row', 'work.delta')).toBeUndefined();
  });
});

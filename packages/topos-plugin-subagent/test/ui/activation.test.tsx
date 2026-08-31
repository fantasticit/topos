import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { createUiExtensionRegistry, type UiMountHandle } from '@topos/ui-extension';
import { owner, activateUi } from '@/ui/index.js';

describe('专家执行界面', () => {
  it('报告与原因由插件renderer展示并保留独立的用户折叠状态', async () => {
    const registry = createUiExtensionRegistry();
    const off = await registry.activate(owner, activateUi);
    const contribution = registry.keyed('transcript.row', 'subagent.status')!;
    const changes = contribution.project!(
      { type: 'subagent.status', id: 'a', status: 'failed', reason: 'diagnostic' },
      { seq: 1, ownedRows: [] },
    );
    const change = changes[0]!;
    if (change.op === 'remove') {
      throw new Error('不是更新');
    }
    const row = { extensionData: change.row.payload };
    const node = document.createElement('div');
    let handle: UiMountHandle | undefined;
    await act(async () => {
      handle = contribution.mount(node, { row }, { owner, services: {} }) as UiMountHandle;
    });
    expect(node.querySelector('[data-fail-reason="diagnostic"]')).not.toBeNull();
    expect(node.querySelector('[data-process-detail="reason"]')).not.toBeNull();
    await act(async () => {
      (node.querySelector('[data-process-toggle]') as HTMLElement).click();
      handle?.update({ row });
    });
    expect(node.querySelector('[data-process-content]')).toBeNull();
    await act(async () => {
      handle?.dispose();
    });
    off();
    expect(registry.list('transcript.row')).toEqual([]);
  });
});

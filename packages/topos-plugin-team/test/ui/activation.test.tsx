import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  createUiExtensionRegistry,
  type UiMountHandle,
  type UiSessionEvents,
} from '@topos/ui-extension';
import { activateUi, owner } from '@/ui/index.js';

describe('团队名册与黑板接线', () => {
  it('插件自持会话黑板，终态事件刷新且卸载停止订阅', async () => {
    const registry = createUiExtensionRegistry();
    const off = await registry.activate(owner, activateUi);
    const rowSlot = registry.keyed('transcript.row', 'member.started')!;
    const change = rowSlot.project!(
      {
        type: 'member.started',
        member: 'member',
        expert: 'reviewer',
        workItemId: 'a',
        task: 'task',
      },
      { seq: 1, ownedRows: [] },
    )[0]!;
    if (change.op === 'remove') {
      throw new Error('不是更新');
    }
    const call = vi.fn(async () => ({ topics: [], entries: [] }));
    const unsubscribe = vi.fn();
    let receive: Parameters<UiSessionEvents['subscribe']>[1] | undefined;
    let configurationChanged: (() => void) | undefined;
    const configurationOff = vi.fn();
    const node = document.createElement('div');
    let handle: UiMountHandle | undefined;
    await act(async () => {
      handle = rowSlot.mount(
        node,
        { workspaceId: 'w', sessionId: 's', rows: [{ extensionData: change.row.payload }] },
        {
          owner,
          services: {
            control: { call },
            configuration: {
              subscribe(namespace, listener) {
                expect(namespace).toBe('session.assets');
                configurationChanged = listener;
                return configurationOff;
              },
            },
            events: {
              subscribe: (_id, listener) => {
                receive = listener;
                return unsubscribe;
              },
            },
          },
        },
      ) as UiMountHandle;
    });
    expect(node.querySelector('[data-board-members="1"]')).not.toBeNull();
    expect(call).toHaveBeenCalledWith(`${owner}.board-read`, { workspaceId: 'w', sessionId: 's' });
    const before = call.mock.calls.length;
    await act(async () => {
      receive?.({ event: { type: 'member.report' }, seq: 2, runId: 'r', replay: false });
    });
    expect(call.mock.calls.length).toBe(before + 1);
    await act(async () => {
      configurationChanged?.();
    });
    expect(call.mock.calls.length).toBe(before + 2);
    await act(async () => {
      handle?.dispose();
    });
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(configurationOff).toHaveBeenCalledOnce();
    off();
  });
});

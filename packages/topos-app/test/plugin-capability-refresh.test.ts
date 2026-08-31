import { expect, it, vi } from 'vitest';
import { createHostActions } from '@/host-actions.js';
import { createFakeHost } from '@/../test/fake-host.js';
import type { CapabilityRow, LiveAction } from '@/live-state.js';

const capability: CapabilityRow = {
  id: 'dynamic',
  packageName: 'dynamic-package',
  enabled: false,
  selfEnabled: false,
};

it.each(['approve', 'revoke', 'remove', 'remove-failed'] as const)(
  '%s动作完成后重新回灌能力清单，不保留新增或删除前的卡片',
  async (operation) => {
    const host = createFakeHost();
    const seen: LiveAction[] = [];
    const expected = operation === 'approve' ? [capability] : [];
    const call = vi.fn(async (method: string) => {
      if (method === 'plugin.kernel.remove' && operation === 'remove-failed') {
        throw new Error('delete denied');
      }
      if (method === 'plugin.kernel.list') {
        return { plugins: [], rejected: [] };
      }
      if (method === 'plugin.kernel.commands') {
        return [];
      }
      if (method === 'capability.list') {
        return expected;
      }
      return { wasLoaded: true, restartRequired: false };
    });
    host.call = call;
    const actions = createHostActions(host, 'w', (action) => seen.push(action));
    if (operation === 'approve') {
      await actions.approveKernelPlugin('dynamic-package', 'digest');
    } else if (operation === 'revoke') {
      await actions.revokeKernelPlugin('dynamic-package');
    } else {
      await actions.removeKernelPlugin('dynamic-package');
    }
    expect(call).toHaveBeenCalledWith('capability.list');
    expect(
      seen.filter((action) => action.type === 'hydrate').map((action) => action.capabilities),
    ).toContainEqual(expected);
    if (operation === 'remove-failed') {
      expect(seen).toContainEqual({ type: 'error', message: 'delete denied' });
    }
  },
);

import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useSecurity } from '@/use-security.js';
import type { HostBridge } from '@/host-bridge.js';

describe('安全治理端口接线', () => {
  it('确认和清理预览数量必须由调用方明确传入，工作区不会丢失', async () => {
    const call = vi.fn<HostBridge['call']>(async () => ({}));
    const bridge = { call } as unknown as HostBridge;
    const port = renderHook(() => useSecurity(bridge, 'workspace-a')).result.current!;
    await port.setHighRisk(true);
    expect(call).toHaveBeenLastCalledWith(
      'security.settings.update',
      expect.objectContaining({ workspaceId: 'workspace-a', confirmed: false }),
    );
    await port.setHighRisk(true, true);
    expect(call).toHaveBeenLastCalledWith(
      'security.settings.update',
      expect.objectContaining({ confirmed: true }),
    );
    await port.purge('2026-09-01', '2026-09-02', 42, true);
    expect(call).toHaveBeenLastCalledWith('security.audit.purge', {
      fromDay: '2026-09-01',
      toDay: '2026-09-02',
      expectedRecords: 42,
      confirmed: true,
    });
    expect(renderHook(() => useSecurity(undefined, '')).result.current).toBeUndefined();
  });
});

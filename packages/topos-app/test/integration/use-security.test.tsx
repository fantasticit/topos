import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useSettingsPorts } from '@/app/composition/use-settings-ports.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

describe('安全治理端口接线', () => {
  it('同时加载用户默认与工作区有效模式，不用覆盖值冒充用户默认', async () => {
    const call = vi.fn<HostBridge['call']>(async (_method, params) => ({
      settings: {
        mode: (params as { workspaceId?: string }).workspaceId ? 'standard' : 'autonomous',
      },
      counts: { allow: 0, deny: 0, external: 0 },
      recentBlocked: [],
    }));
    const bridge = {
      call,
      subscribe: () => () => undefined,
      closed: new Promise<void>(() => undefined),
    } as unknown as HostBridge;
    const port = renderHook(() => useSettingsPorts(bridge, 'workspace-a', () => undefined)).result
      .current.security!;
    await expect(port.loadOverview()).resolves.toMatchObject({
      settings: { mode: 'standard' },
      userSettings: { mode: 'autonomous' },
    });
    expect(call).toHaveBeenCalledWith('security.overview', {});
    expect(call).toHaveBeenCalledWith('security.overview', { workspaceId: 'workspace-a' });
  });
  it('导出必须请求宿主落盘并收到有效路径，缺失回执显式失败', async () => {
    const call = vi
      .fn<HostBridge['call']>()
      .mockResolvedValueOnce({ path: 'C:\\private\\audit.csv' })
      .mockResolvedValue({});
    const bridge = {
      call,
      subscribe: () => () => undefined,
      closed: new Promise<void>(() => undefined),
    } as unknown as HostBridge;
    const port = renderHook(() => useSettingsPorts(bridge, 'workspace-a', () => undefined)).result
      .current.security!;
    await expect(port.exportAudit('csv')).resolves.toBe('C:\\private\\audit.csv');
    expect(call).toHaveBeenLastCalledWith('security.audit.export', {
      format: 'csv',
      destination: 'file',
      confirmed: false,
      workspaceId: 'workspace-a',
    });
    await expect(port.exportAudit('csv')).rejects.toThrow();
    await port.revealExports();
    expect(call).toHaveBeenLastCalledWith('security.audit.reveal-export', {});
  });
  it('确认和清理预览数量必须由调用方明确传入，工作区不会丢失', async () => {
    const call = vi.fn<HostBridge['call']>(async () => ({}));
    const bridge = {
      call,
      subscribe: () => () => undefined,
      closed: new Promise<void>(() => undefined),
    } as unknown as HostBridge;
    const port = renderHook(() => useSettingsPorts(bridge, 'workspace-a', () => undefined)).result
      .current.security!;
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
    expect(
      renderHook(() => useSettingsPorts(undefined, '', () => undefined)).result.current.security,
    ).toBeUndefined();
  });
});

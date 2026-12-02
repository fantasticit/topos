import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useDesktopPrivacy } from '@/features/preferences/application/index.js';
import type { HostBridge } from '@/platform/host/contracts/host-bridge.js';

afterEach(cleanup);
it('连接切换的第一次渲染即遮挡，不能沿用旧连接的可见回执', async () => {
  const bridge = (call: HostBridge['call']): HostBridge => ({
    call,
    attach: vi.fn(),
    subscribe: () => () => undefined,
    close: vi.fn(),
    closed: new Promise(() => undefined),
  });
  const first = bridge(async () => ({ phase: 'visible', generation: 0 }));
  const second = bridge(() => new Promise(() => undefined));
  const observations: { bridge: HostBridge; covered: boolean }[] = [];
  function Probe({ connection }: { connection: HostBridge }) {
    const privacy = useDesktopPrivacy(connection);
    observations.push({ bridge: connection, covered: privacy.covered });
    return null;
  }
  const view = render(<Probe connection={first} />);
  await waitFor(() =>
    expect(observations.some((entry) => entry.bridge === first && !entry.covered)).toBe(true),
  );
  view.rerender(<Probe connection={second} />);
  expect(observations.find((entry) => entry.bridge === second)?.covered).toBe(true);
});

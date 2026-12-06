/**
 * 对话右侧「浏览器」页签（U30）的三种状态与两个动作。后端是假的；定位用数据属性与角色，不断言文案。
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { LIVE_FRAME, LIVE_PAUSE, LIVE_RESUME, type LiveFrame } from '@/live-methods.js';
import { LiveView, LIVE_POLL_MS } from '@/surface/LiveView.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const OPERATING: LiveFrame = {
  state: 'operating',
  url: 'http://127.0.0.1:3000/settings',
  image: 'AAAA',
};

function mount(initial: LiveFrame) {
  let frame = initial;
  const callControl = vi.fn(async (method: string) => {
    if (method === LIVE_PAUSE) {
      frame = { ...OPERATING, state: 'paused' };
      return { paused: true };
    }
    if (method === LIVE_RESUME) {
      frame = OPERATING;
      return {};
    }
    return method === LIVE_FRAME ? frame : undefined;
  });
  const report = vi.fn(async (_sent: { readonly active?: boolean }) => undefined);
  render(
    <LiveView client={{ callControl, report } as unknown as PluginSurfaceClient} sessionId="s1" />,
  );
  return {
    callControl,
    report,
    set: (next: LiveFrame) => {
      frame = next;
    },
  };
}

const stateOf = () =>
  document.querySelector('[data-browser-live]')?.getAttribute('data-browser-live');
const actionOf = () => document.querySelector<HTMLElement>('[data-browser-live-action]');
const activeReports = (report: ReturnType<typeof mount>['report']) =>
  report.mock.calls.map(([sent]) => sent.active);

describe('浏览器页签', () => {
  it('会话没有用过浏览器：空态，页签不出现（报 inactive）', async () => {
    const { report } = mount({ state: 'idle' });
    await waitFor(() => expect(stateOf()).toBe('idle'));
    expect(activeReports(report)).not.toContain(true);
    expect(actionOf()).toBeNull();
  });

  it('操作中：画面、地址与暂停按钮；页签出现；之后空闲仍留在空态', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { report, set, callControl } = mount(OPERATING);
    await waitFor(() => expect(stateOf()).toBe('operating'));
    expect(document.querySelector('[data-browser-live-frame]')).not.toBeNull();
    expect(actionOf()?.getAttribute('data-browser-live-action')).toBe('pause');
    expect(activeReports(report)).toContain(true);

    set({ state: 'idle' });
    const before = callControl.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVE_POLL_MS);
    });
    expect(callControl.mock.calls.length).toBeGreaterThan(before);
    await waitFor(() => expect(stateOf()).toBe('idle'));
    expect(activeReports(report).at(-1)).toBe(true);
  });

  it('暂停并接管 → 已暂停（交还按钮）；交还 → 回到操作中', async () => {
    const { callControl } = mount(OPERATING);
    await waitFor(() => expect(stateOf()).toBe('operating'));
    fireEvent.click(actionOf()!);
    await waitFor(() => expect(stateOf()).toBe('paused'));
    expect(callControl).toHaveBeenCalledWith(LIVE_PAUSE, { sessionId: 's1' });
    expect(actionOf()?.getAttribute('data-browser-live-action')).toBe('resume');
    expect(document.querySelector('[data-browser-live-frame]')).not.toBeNull();

    await waitFor(() => expect(actionOf()?.classList.contains('ant-btn-loading')).toBe(false));
    fireEvent.click(actionOf()!);
    await waitFor(() => expect(stateOf()).toBe('operating'));
    expect(callControl).toHaveBeenCalledWith(LIVE_RESUME, { sessionId: 's1' });
  });
});

import userEvent from '@testing-library/user-event';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OnlineUpdateNotice } from '@/features/diagnostics/ui/OnlineUpdateNotice.js';
import { useOnlineUpdate } from '@/features/diagnostics/application/use-online-update.js';
import type { OnlineUpdateState } from '@/features/diagnostics/model/online-update.js';

afterEach(() => {
  vi.useRealTimers();
});
const candidate = { version: '0.1.150', notes: '' };
const ready: OnlineUpdateState = { phase: 'ready', route: 'signed', candidate };
it('下载完成才出现，包路线和未验签状态不能显示', () => {
  const execute = vi.fn();
  const view = render(
    <OnlineUpdateNotice state={{ ...ready, phase: 'downloading' }} execute={execute} />,
  );
  expect(view.container.querySelector('[data-update-notice]')).toBeNull();
  view.rerender(<OnlineUpdateNotice state={ready} execute={execute} />);
  expect(view.container.querySelector('[data-update-notice][data-leaving="false"]')).not.toBeNull();
  view.rerender(<OnlineUpdateNotice state={{ ...ready, route: 'package' }} execute={execute} />);
  expect(view.container.querySelector('[data-update-notice][data-leaving="false"]')).toBeNull();
});
it('关闭写入原生偏好，同一版本跨重挂载不提醒，新版本再次出现', async () => {
  vi.useFakeTimers();
  let persisted: string | undefined;
  let state = ready;
  const invoke = vi.fn(async (action: string) => {
    if (action === 'dismiss') {
      persisted = state.candidate?.version;
    }
    return { ...state, dismissedVersion: persisted };
  });
  function Fixture() {
    const update = useOnlineUpdate(true, invoke);
    return <OnlineUpdateNotice state={update.state} execute={update.execute} />;
  }
  const view = render(<Fixture />);
  await act(async () => undefined);
  await act(async () => {
    fireEvent.click(view.container.querySelector('button')!);
  });
  expect(invoke).toHaveBeenCalledWith('dismiss', undefined);
  view.unmount();
  const restored = render(<Fixture />);
  await act(async () => undefined);
  expect(restored.container.querySelector('[data-update-notice]')).toBeNull();
  state = { ...ready, candidate: { ...candidate, version: '0.1.151' } };
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(
    restored.container.querySelector('[data-update-notice][data-leaving="false"]'),
  ).not.toBeNull();
});
it('立即重启只发安装意图，原生统一负责安装与重启屏障', async () => {
  const execute = vi.fn(async () => undefined);
  const view = render(<OnlineUpdateNotice state={ready} execute={execute} />);
  const buttons = view.container.querySelectorAll('button');
  await act(async () => {
    fireEvent.click(buttons[buttons.length - 1]!);
  });
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute).toHaveBeenCalledWith('install');
});

it('公告入口提供原生按钮语义且键盘确认后打开现有公告弹窗', async () => {
  const view = render(<OnlineUpdateNotice state={ready} execute={vi.fn()} />);
  const notes = view.container.querySelector<HTMLButtonElement>('[data-update-notes]')!;
  expect(notes).toBeInstanceOf(HTMLButtonElement);
  expect(notes.type).toBe('button');
  expect(notes.hasAttribute('href')).toBe(false);
  notes.focus();
  expect(document.activeElement).toBe(notes);
  await userEvent.setup().keyboard('{Enter}');
  await waitFor(() => expect(view.queryByRole('dialog')).not.toBeNull());
});

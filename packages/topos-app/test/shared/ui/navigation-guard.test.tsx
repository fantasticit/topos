import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  NavigationGuardProvider,
  NavigationGuardDialog,
  useNavigationGuard,
} from '@/shared/ui/NavigationGuard.js';
import { useWindowDraft } from '@/shared/ui/use-window-draft.js';
import { windowEdits } from '@/shared/ui/window-edit-state.js';

afterEach(() => {
  for (const input of screen.queryAllByRole('textbox')) {
    fireEvent.change(input, { target: { value: '' } });
  }
  act(() => windowEdits.composition(false));
  cleanup();
});
function Editor({ navigate }: { navigate: () => void }) {
  const [text, setText] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const request = useNavigationGuard();
  useWindowDraft(text, 0, { active: () => field.current !== null, discard: () => setText('') });
  return (
    <>
      <textarea
        ref={field}
        aria-label="内容"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <button onClick={() => void request(navigate)}>切换</button>
    </>
  );
}
function setup(navigate: () => void) {
  return render(
    <NavigationGuardProvider>
      <Editor navigate={navigate} />
      <NavigationGuardDialog />
    </NavigationGuardProvider>,
  );
}
it('导航请求先登记真实写入，承载卸载后实际请求结束仍能清除写入事实', async () => {
  let complete: (() => void) | undefined;
  const pending = new Promise<void>((resolve) => {
    complete = resolve;
  });
  const view = setup(() => pending);
  fireEvent.click(screen.getByRole('button', { name: '切换' }));
  expect(windowEdits.read().pendingWrites).toBe(1);
  view.unmount();
  await act(async () => {
    complete?.();
    await pending;
  });
  expect(windowEdits.read().pendingWrites).toBe(0);
  expect(windowEdits.locked).toBe(false);
});
it('确认前不导航，返回保留输入，确认后由 owner 清空再导航', async () => {
  const navigate = vi.fn();
  setup(navigate);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '尚未发送' } });
  fireEvent.click(screen.getByRole('button', { name: '切换' }));
  const dialog = await screen.findByRole('dialog');
  expect(navigate).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: '返回编辑' }));
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('尚未发送');
  fireEvent.click(screen.getByRole('button', { name: '切换' }));
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: '仍要离开' }),
  );
  await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
});
it('确认期间出现新输入或组合输入，旧确认不能放行', async () => {
  const navigate = vi.fn();
  setup(navigate);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '第一版' } });
  fireEvent.click(screen.getByRole('button', { name: '切换' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '最新输入' } });
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: '仍要离开' }),
  );
  expect(navigate).not.toHaveBeenCalled();
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('最新输入');
  fireEvent.compositionStart(screen.getByRole('textbox'));
  expect(
    (
      within(screen.getByRole('dialog')).getByRole('button', {
        name: '仍要离开',
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
});

it('空输入不确认，有可保留草稿则确认后保留内容并完成导航', async () => {
  const navigate = vi.fn();
  function Draft() {
    const [text, setText] = useState('');
    const request = useNavigationGuard();
    useWindowDraft(text, 0, { active: () => true, preserve: () => undefined });
    return (
      <>
        <input value={text} onChange={(event) => setText(event.target.value)} />
        <button onClick={() => void request(navigate)}>目标</button>
      </>
    );
  }
  render(
    <NavigationGuardProvider>
      <Draft />
      <NavigationGuardDialog />
    </NavigationGuardProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: '目标' }));
  await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '保留内容' } });
  fireEvent.click(screen.getByRole('button', { name: '目标' }));
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: '保留草稿并离开' }),
  );
  await waitFor(() => expect(navigate).toHaveBeenCalledTimes(2));
  expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('保留内容');
});

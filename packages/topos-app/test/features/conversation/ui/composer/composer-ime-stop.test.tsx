import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { ComposerToolbarProvider } from '@/features/conversation/ui/composer/composer-toolbar-context.js';

afterEach(cleanup);

async function busyComposer() {
  const stop = vi.fn();
  const view = render(
    <ComposerToolbarProvider>
      <AppComposer
        workspaceId="w"
        sandboxMode="read-only"
        placement="transcript"
        dispatch={vi.fn()}
        onSend={vi.fn()}
        onStop={stop}
        modelReady
        busy
      />
    </ComposerToolbarProvider>,
  );
  const editor = await vi.waitFor(() => {
    const found = view.container.querySelector<HTMLElement>('[data-composer-input]');
    expect(found).not.toBeNull();
    return found!;
  });
  return { stop, editor };
}

it('输入法组字时按停止快捷键只取消候选，不停止正在运行的任务', async () => {
  const { stop, editor } = await busyComposer();
  fireEvent.keyDown(editor, { key: 'Escape', code: 'Escape', isComposing: true });
  fireEvent.keyDown(editor, { key: 'Escape', code: 'Escape', keyCode: 229 });
  expect(stop).not.toHaveBeenCalled();
  fireEvent.keyDown(editor, { key: 'Escape', code: 'Escape' });
  expect(stop).toHaveBeenCalledTimes(1);
});

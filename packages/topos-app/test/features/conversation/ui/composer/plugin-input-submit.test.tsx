import { act, cleanup, fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { ComposerToolbarProvider } from '@/features/conversation/ui/composer/composer-toolbar-context.js';
import {
  ComposerAddressContext,
  type ComposerInputPort,
} from '@/features/conversation/ui/composer/composer-address.js';

afterEach(cleanup);
function fixture(busy = false, modelReady = true) {
  let port: ComposerInputPort | undefined;
  const send = vi.fn();
  const stop = vi.fn();
  const address = {
    annotate: vi.fn(),
    bindInput: (next: ComposerInputPort) => {
      port = next;
      return () => {
        if (port === next) {
          port = undefined;
        }
      };
    },
  };
  const view = render(
    <ComposerAddressContext.Provider value={address}>
      <ComposerToolbarProvider>
        <AppComposer
          workspaceId="w"
          sandboxMode="read-only"
          placement="transcript"
          dispatch={vi.fn()}
          onSend={send}
          onStop={stop}
          modelReady={modelReady}
          busy={busy}
          onUpload={async () => ({ path: 'uploads/one.txt' })}
        />
      </ComposerToolbarProvider>
    </ComposerAddressContext.Provider>,
  );
  return {
    view,
    send,
    stop,
    port: () => port!,
    editor: () => view.container.querySelector<HTMLElement>('[data-composer-input]')!,
  };
}

it('凭证快捷发送走真实表单并保留原草稿；空草稿忙态也不能误触任务停止', async () => {
  for (const busy of [false, true]) {
    const f = fixture(busy);
    await vi.waitFor(() => expect(f.editor()).not.toBeNull());
    if (!busy) {
      await userEvent.setup().type(f.editor(), '原稿');
    }
    const ticket = f.port().captureInput()!;
    let accepted = false;
    act(() => {
      accepted = f.port().submitInput!(ticket, '新增').accepted;
    });
    expect(accepted).toBe(true);
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(f.send.mock.calls[0]![0].text).toBe(busy ? '新增' : '原稿新增');
    expect(f.stop).not.toHaveBeenCalled();
    act(() => {
      expect(f.port().submitInput!(ticket, '重复')).toEqual({ applied: false, accepted: false });
    });
    expect(f.send).toHaveBeenCalledTimes(1);
    cleanup();
  }
});

it('草稿在转写期间改动后拒绝过期凭证，不覆盖也不发送', async () => {
  const f = fixture();
  await vi.waitFor(() => expect(f.editor()).not.toBeNull());
  const ticket = f.port().captureInput()!;
  await userEvent.setup().type(f.editor(), '用户新编辑');
  act(() => {
    expect(f.port().submitInput!(ticket, '迟到结果')).toEqual({ applied: false, accepted: false });
  });
  expect(f.send).not.toHaveBeenCalled();
  expect(f.editor().textContent).toBe('用户新编辑');
});

it('模型门禁拒绝发送时保留组合文字，不绕过原发送规则', async () => {
  const f = fixture(false, false);
  await vi.waitFor(() => expect(f.editor()).not.toBeNull());
  const ticket = f.port().captureInput()!;
  act(() => {
    expect(f.port().submitInput!(ticket, '待配置后发送')).toEqual({
      applied: true,
      accepted: false,
    });
  });
  expect(f.send).not.toHaveBeenCalled();
  expect(f.editor().textContent).toBe('待配置后发送');
});

async function attach(view: ReturnType<typeof render>) {
  fireEvent.click(view.getByRole('button', { name: '添加' }));
  const input = await vi.waitFor(() => {
    const node = view.baseElement.querySelector<HTMLInputElement>('[data-composer-attach-input]');
    expect(node).not.toBeNull();
    return node!;
  });
  fireEvent.change(input, { target: { files: [new File(['a'], 'one.txt')] } });
  await view.findByRole('button', { name: '移除 one.txt' });
}

it('快捷发送保留原附件，附件在捕获后变化则不自动发送', async () => {
  const f = fixture();
  await vi.waitFor(() => expect(f.editor()).not.toBeNull());
  const stale = f.port().captureInput()!;
  await attach(f.view);
  act(() => {
    expect(f.port().submitInput!(stale, '迟到文字')).toEqual({ applied: false, accepted: false });
  });
  expect(f.send).not.toHaveBeenCalled();
  const current = f.port().captureInput()!;
  act(() => {
    expect(f.port().submitInput!(current, '任务正文').accepted).toBe(true);
  });
  expect(f.send).toHaveBeenCalledTimes(1);
  expect(f.send.mock.calls[0]![0].text).toContain('uploads/one.txt');
  expect(f.send.mock.calls[0]![0].text).toContain('任务正文');
});

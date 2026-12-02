import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { JsonFileInput } from '@/platform/desktop/JsonFileInput.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('系统选择取消保留调用方草稿，选择成功才交付字节，失败允许重新选择', async () => {
  const invoke = vi
    .fn()
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ name: 'config.json', text: '{"value":1}' })
    .mockRejectedValueOnce(new Error('unreadable'));
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  const onFile = vi.fn();
  const onError = vi.fn();
  const view = render(<JsonFileInput label="选择文件" onFile={onFile} onError={onError} />);
  const button = view.getByRole('button');
  await act(async () => {
    fireEvent.click(button);
  });
  await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
  expect(onFile).not.toHaveBeenCalled();
  expect(view.container.querySelector('input')).toBeNull();
  await act(async () => {
    fireEvent.click(button);
  });
  await waitFor(() => expect(onFile).toHaveBeenCalledTimes(1));
  const chosen = onFile.mock.calls[0]?.[0] as File;
  expect(chosen.size).toBe(new TextEncoder().encode('{"value":1}').length);
  await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
  await act(async () => {
    fireEvent.click(button);
  });
  await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
  expect(onFile).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
});

it('选择器打开期间切换目标，迟到文件不回填新目标', async () => {
  let finish: ((value: unknown) => void) | undefined;
  vi.stubGlobal('__TAURI_INTERNALS__', {
    invoke: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  const onFile = vi.fn();
  const onError = vi.fn();
  const view = render(
    <JsonFileInput label="选择文件" scopeKey="scope-a" onFile={onFile} onError={onError} />,
  );
  fireEvent.click(view.getByRole('button'));
  view.rerender(
    <JsonFileInput label="选择文件" scopeKey="scope-b" onFile={onFile} onError={onError} />,
  );
  await act(async () => {
    finish?.({ name: 'config.json', text: '{}' });
  });
  expect(onFile).not.toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
  expect(view.getByRole('button').hasAttribute('disabled')).toBe(false);
});

import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FilePicker } from '@topos/ui/v6.js';

afterEach(cleanup);

it('网页选择器拒绝格式及大小不符的文件，合法字节才交付调用方', async () => {
  const change = vi.fn();
  const view = render(
    <FilePicker label="本机文件" accept=".json" maxBytes={8} onChange={change} />,
  );
  for (const file of [new File(['{}'], 'bad.txt'), new File(['123456789'], 'large.json')]) {
    await act(async () => {
      fireEvent.change(view.container.querySelector('input[type="file"]')!, {
        target: { files: [file] },
      });
    });
    await waitFor(() => expect(view.queryByRole('alert')).not.toBeNull());
    expect(change).not.toHaveBeenCalled();
  }
  const valid = new File(['{}'], 'valid.json', { type: 'application/json' });
  await act(async () => {
    fireEvent.change(view.container.querySelector('input[type="file"]')!, {
      target: { files: [valid] },
    });
  });
  await waitFor(() => expect(change).toHaveBeenCalledTimes(1));
  expect(change.mock.calls[0]?.[0].size).toBe(valid.size);
  expect(view.queryByRole('alert')).toBeNull();
});

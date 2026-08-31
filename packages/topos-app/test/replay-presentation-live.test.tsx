import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { appPresentations } from '@/ui-extensions.js';
import { ReplayEntryRow } from '@/ReplayEntryRow.js';
afterEach(cleanup);
it('已打开的历史详情随插件呈现卸载即时回到原始记录', async () => {
  const entry = {
    kind: 'other',
    seq: 1,
    eventType: 'extension',
    extType: 'live-fixture',
    extensionPayload: { text: 'original' },
  } as const;
  const off = appPresentations.register('fixture-live', {
    replay: { 'live-fixture': { label: '显示', body: { path: 'extensionPayload.text' } } },
  });
  try {
    render(<ReplayEntryRow entry={entry} />);
    fireEvent.click(document.querySelector('[data-replay-body]')!);
    expect(document.querySelector('[data-replay-body-text]')?.getAttribute('data-body-chars')).toBe(
      '8',
    );
    await act(async () => off());
    expect(JSON.parse(document.querySelector('[data-replay-body-text]')!.textContent!)).toEqual(
      entry.extensionPayload,
    );
  } finally {
    off();
  }
});

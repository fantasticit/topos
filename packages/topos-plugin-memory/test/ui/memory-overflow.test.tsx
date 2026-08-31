import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryCenter } from '@/ui/MemoryCenter.js';
import { memoryPort } from '@/../test/ui/memory-fixture.js';
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('长记忆可展开再收起，不截断原始正文', async () => {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(200);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(20);
  render(<MemoryCenter port={memoryPort()} />);
  await waitFor(() => expect(document.querySelector('[data-memory-expand="u"]')).not.toBeNull());
  const toggle = document.querySelector('[data-memory-expand="u"]')!;
  fireEvent.click(toggle);
  expect(
    document
      .querySelector('[data-memory-record="u"] [data-memory-text]')
      ?.getAttribute('data-expanded'),
  ).toBe('true');
  fireEvent.click(toggle);
  expect(
    document
      .querySelector('[data-memory-record="u"] [data-memory-text]')
      ?.getAttribute('data-expanded'),
  ).toBe('false');
});

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BrandRepositoryLink } from '@/features/diagnostics/ui/BrandRepositoryLink.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const declared = JSON.parse(
  readFileSync(resolve('../../distribution/topos-brand.json'), 'utf8'),
) as { repositoryUrl: string };
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('网页保留声明地址的新标签默认行为，复制使用同一声明', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  render(<BrandRepositoryLink />);
  const link = screen.getByRole('link');
  expect(link.getAttribute('href')).toBe(declared.repositoryUrl);
  expect(link.getAttribute('target')).toBe('_blank');
  expect(fireEvent.click(link)).toBe(true);
  fireEvent.click(screen.getByRole('button'));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(declared.repositoryUrl));
});
it('桌面链接阻止网页默认行为并交给既有外部打开命令', async () => {
  const invoke = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  render(<BrandRepositoryLink />);
  expect(fireEvent.click(screen.getByRole('link'))).toBe(false);
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('open_external', { url: declared.repositoryUrl }),
  );
});
it('剪贴板不可用时保留可手动选择的链接并提供失败反馈', async () => {
  vi.stubGlobal('navigator', {
    ...navigator,
    clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
  });
  render(<BrandRepositoryLink />);
  fireEvent.click(screen.getByRole('button'));
  await screen.findByRole('alert');
  expect(screen.getByRole('link').getAttribute('href')).toBe(declared.repositoryUrl);
});

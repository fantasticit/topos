import type { ProcessContext } from '@topos/core';
import type { DocumentRenderer } from '@topos/document-render';
import { expect, it } from 'vitest';
import { vi } from 'vitest';

import { documentPreviewProviderContribution } from '@/preview-provider.js';

it('DOCX 预览贡献将原件转成 PDF 并保存派生资源', async () => {
  const source = new TextEncoder().encode('docx-content');
  const pdf = new TextEncoder().encode('%PDF-converted');
  const renderer = {
    supports: (name: string) => name.endsWith('.docx'),
    status: async () => ({
      available: true,
      version: '1',
      executable: 'local',
      cacheSignature: 'v1',
    }),
    toPdf: vi.fn(async ({ bytes }: { bytes: Uint8Array }) => {
      expect(bytes).toEqual(source);
      return pdf;
    }),
  } as unknown as DocumentRenderer;
  const contribution = documentPreviewProviderContribution({ of: () => renderer });
  const provider = contribution.create({} as ProcessContext);
  let written: Uint8Array | undefined;
  const input = {
    locator: 'original',
    mediaType: 'application/zip',
    name: 'report.docx',
    bytes: source.byteLength,
    digest: 'd'.repeat(64),
    read: vi.fn(async () => source),
    write: vi.fn(async (bytes: Uint8Array) => {
      written = bytes;
      return 'preview-pdf';
    }),
  };
  const result = await provider.generate(input);
  await provider.generate(input);
  expect(provider.supports('application/zip', 'report.docx')).toBe(true);
  expect(provider.supports('application/zip', 'archive.zip')).toBe(false);
  expect(written).toEqual(pdf);
  expect(renderer.toPdf).toHaveBeenCalledOnce();
  expect(input.read).toHaveBeenCalledOnce();
  expect(input.write).toHaveBeenCalledOnce();
  expect(result.resource).toEqual({ locator: 'preview-pdf', mediaType: 'application/pdf' });
  await provider.generate({
    ...input,
    name: 'report',
    mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    digest: 'e'.repeat(64),
  });
  expect(
    provider.supports(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'report',
    ),
  ).toBe(true);
  expect(renderer.toPdf).toHaveBeenLastCalledWith({ name: 'report.docx', bytes: source });
});

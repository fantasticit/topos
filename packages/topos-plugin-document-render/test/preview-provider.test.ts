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
  const provider = contribution.create({
    blobs: { stat: async () => ({ locator: 'preview-pdf', bytes: pdf.byteLength }) },
  } as unknown as ProcessContext);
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

it('缓存的派生资源已丢失时重新转换，而不是持续返回失效定位符', async () => {
  const toPdf = vi.fn(async () => new TextEncoder().encode('%PDF-converted'));
  const renderer = {
    supports: () => true,
    status: async () => ({
      available: true,
      version: '1',
      executable: 'local',
      cacheSignature: 'v1',
    }),
    toPdf,
  } as unknown as DocumentRenderer;
  const present = new Set(['derived-1']);
  const stat = vi.fn(async (locator: string) =>
    present.has(locator) ? { locator, bytes: 14 } : undefined,
  );
  const process = { blobs: { stat } } as unknown as ProcessContext;
  const provider = documentPreviewProviderContribution({ of: () => renderer }).create(process);
  let writes = 0;
  const input = {
    locator: 'original',
    mediaType: 'application/zip',
    name: 'report.docx',
    bytes: 3,
    digest: 'd'.repeat(64),
    read: async () => new TextEncoder().encode('doc'),
    write: async () => `derived-${++writes}`,
  };

  expect((await provider.generate(input)).resource?.locator).toBe('derived-1');
  present.delete('derived-1');
  expect((await provider.generate(input)).resource?.locator).toBe('derived-2');
  expect(toPdf).toHaveBeenCalledTimes(2);
  expect(stat).toHaveBeenCalledWith('derived-1');
});

it('同键并发首次转换和失效重建都只生成一次', async () => {
  const toPdf = vi.fn(async () => {
    await Promise.resolve();
    return new TextEncoder().encode('%PDF-converted');
  });
  const renderer = {
    supports: () => true,
    status: async () => ({
      available: true,
      version: '1',
      executable: 'local',
      cacheSignature: 'v1',
    }),
    toPdf,
  } as unknown as DocumentRenderer;
  const present = new Set<string>();
  const process = {
    blobs: {
      stat: async (locator: string) => (present.has(locator) ? { locator, bytes: 14 } : undefined),
    },
  } as unknown as ProcessContext;
  const provider = documentPreviewProviderContribution({ of: () => renderer }).create(process);
  let writes = 0;
  const input = {
    locator: 'original',
    mediaType: 'application/zip',
    name: 'report.docx',
    bytes: 3,
    digest: 'd'.repeat(64),
    read: async () => new TextEncoder().encode('doc'),
    write: async () => {
      const locator = `derived-${++writes}`;
      present.add(locator);
      return locator;
    },
  };

  const first = await Promise.all([provider.generate(input), provider.generate(input)]);
  expect(first[0]?.resource?.locator).toBe(first[1]?.resource?.locator);
  expect(toPdf).toHaveBeenCalledTimes(1);
  present.delete(first[0]!.resource!.locator);
  const rebuilt = await Promise.all([provider.generate(input), provider.generate(input)]);
  expect(rebuilt[0]?.resource?.locator).toBe(rebuilt[1]?.resource?.locator);
  expect(toPdf).toHaveBeenCalledTimes(2);
});

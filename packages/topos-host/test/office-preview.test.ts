import { describe, expect, it } from 'vitest';

import {
  createLibreOfficePreviewProvider,
  createPdfPreviewProvider,
  createPptxPreviewProvider,
} from '@/office-preview.js';

describe('PDF 预览提供方', () => {
  it('直接复用原始对象，不复制字节也不制造地址', async () => {
    let reads = 0;
    const provider = createPdfPreviewProvider();

    const preview = await provider.generate({
      locator: 'original-pdf',
      digest: 'd'.repeat(64),
      mediaType: 'application/pdf',
      bytes: 120,
      name: 'report.pdf',
      read: async () => {
        reads += 1;
        return new Uint8Array();
      },
      write: async () => 'unexpected',
    });

    expect(reads).toBe(0);
    expect(preview.resource).toEqual({
      locator: 'original-pdf',
      mediaType: 'application/pdf',
    });
  });
});

describe('PPTX 预览提供方', () => {
  it('复用原始 PPTX 对象，既不转码也不复制字节', async () => {
    let reads = 0;
    const provider = createPptxPreviewProvider();
    const preview = await provider.generate({
      locator: 'original-pptx',
      digest: 'p'.repeat(64),
      mediaType: 'application/octet-stream',
      bytes: 1024,
      name: 'deck.PPTX',
      read: async () => {
        reads += 1;
        return new Uint8Array();
      },
      write: async () => 'unexpected',
    });

    expect(provider.supports('application/octet-stream', 'deck.PPTX')).toBe(true);
    expect(provider.supports('', 'deck.pptx')).toBe(true);
    expect(provider.supports('application/vnd.ms-powerpoint', 'deck.ppt')).toBe(false);
    expect(reads).toBe(0);
    expect(preview.resource).toEqual({
      locator: 'original-pptx',
      mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    });
  });
});

describe('LibreOffice 预览提供方', () => {
  it('按扩展名识别被登记为通用二进制的 Office 文件', () => {
    const provider = createLibreOfficePreviewProvider();

    expect(provider.supports('application/octet-stream', 'deck.pptx')).toBe(true);
    expect(provider.supports('application/octet-stream', 'archive.zip')).toBe(false);
  });

  it('把 Word、演示文稿和工作簿转换成 PDF 后写回对象库', async () => {
    const converted: string[] = [];
    const written: Uint8Array[] = [];
    const provider = createLibreOfficePreviewProvider({
      convert: async (input) => {
        converted.push(input.name);
        return new TextEncoder().encode('converted-pdf');
      },
    });

    const preview = await provider.generate({
      locator: 'source-office',
      digest: 'a'.repeat(64),
      mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      bytes: 1024,
      name: 'deck.pptx',
      read: async () => new TextEncoder().encode('office'),
      write: async (content) => {
        written.push(content);
        return 'converted-locator';
      },
    });

    expect(converted).toEqual(['deck.pptx']);
    expect(new TextDecoder().decode(written[0])).toBe('converted-pdf');
    expect(preview.resource).toEqual({
      locator: 'converted-locator',
      mediaType: 'application/pdf',
    });
  });

  it('输入超过上限时在启动转换器之前拒绝，交给预览接缝降级', async () => {
    let conversions = 0;
    const provider = createLibreOfficePreviewProvider({
      maxInputBytes: 8,
      convert: async () => {
        conversions += 1;
        return new Uint8Array();
      },
    });

    await expect(
      provider.generate({
        locator: 'large-office',
        digest: 'b'.repeat(64),
        mediaType: 'application/msword',
        bytes: 9,
        name: 'large.doc',
        read: async () => new Uint8Array(9),
        write: async () => 'unused',
      }),
    ).rejects.toThrow('超过');
    expect(conversions).toBe(0);
  });

  it('实际读取字节超过上限时拒绝，不信任偏小的元数据', async () => {
    let conversions = 0;
    const provider = createLibreOfficePreviewProvider({
      maxInputBytes: 8,
      convert: async () => {
        conversions += 1;
        return new Uint8Array();
      },
    });

    await expect(
      provider.generate({
        locator: 'dishonest-office',
        digest: 'd'.repeat(64),
        mediaType: 'application/msword',
        bytes: 1,
        name: 'large.doc',
        read: async () => new Uint8Array(9),
        write: async () => 'unused',
      }),
    ).rejects.toThrow('超过');
    expect(conversions).toBe(0);
  });

  it('同一内容摘要重复预览只转换一次', async () => {
    let conversions = 0;
    const provider = createLibreOfficePreviewProvider({
      convert: async () => {
        conversions += 1;
        return new TextEncoder().encode('pdf');
      },
    });
    const input = {
      locator: 'office',
      digest: 'c'.repeat(64),
      mediaType: 'application/msword',
      bytes: 6,
      name: 'same.doc',
      read: async () => new TextEncoder().encode('office'),
      write: async () => 'pdf-locator',
    };

    await provider.generate(input);
    await provider.generate(input);

    expect(conversions).toBe(1);
  });
});

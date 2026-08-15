import { describe, expect, it } from 'vitest';

import { decodePreviewText, previewModeOf } from '@/library-preview.js';

describe('产物预览形态', () => {
  it('按媒体类型分形态，未知类型降级而不抛', () => {
    expect(previewModeOf('image/png')).toBe('image');
    expect(previewModeOf('image/svg+xml')).toBe('image');
    expect(previewModeOf('text/markdown')).toBe('text');
    expect(previewModeOf('application/json')).toBe('text');
    expect(previewModeOf('application/pdf')).toBe('pdf');
    expect(previewModeOf('application/zip')).toBe('degraded');
  });

  it('文本解码用替换字符，不把误标二进制当成失败', () => {
    expect(decodePreviewText(new Uint8Array([104, 105]))).toBe('hi');
  });
});

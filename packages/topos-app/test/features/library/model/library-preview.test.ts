import { describe, expect, it } from 'vitest';

import { decodePreviewText, previewModeOf } from '@/features/library/model/library-preview.js';

describe('产物预览形态', () => {
  it('按媒体类型分形态，未知类型降级而不抛', () => {
    expect(previewModeOf('image/png')).toBe('image');
    expect(previewModeOf('image/svg+xml')).toBe('image');
    expect(previewModeOf('text/markdown')).toBe('markdown');
    expect(previewModeOf('application/json')).toBe('text');
    expect(previewModeOf('application/pdf')).toBe('pdf');
    expect(previewModeOf('application/zip')).toBe('degraded');
  });

  it('媒体类型不可靠时按文件名识别 Markdown 与常规代码文件', () => {
    expect(previewModeOf('application/octet-stream', 'README.md')).toBe('markdown');
    expect(previewModeOf('application/octet-stream', 'src/view.tsx')).toBe('text');
    expect(previewModeOf('application/octet-stream', 'scripts/release.py')).toBe('text');
    expect(previewModeOf('application/octet-stream', 'Dockerfile')).toBe('text');
    expect(previewModeOf('application/octet-stream', 'bundle.zip')).toBe('degraded');
  });

  it('明确的二进制媒体类型不会被文本扩展名覆盖', () => {
    expect(previewModeOf('application/zip', 'archive.md')).toBe('degraded');
    expect(previewModeOf('application/vnd.microsoft.portable-executable', 'payload.ts')).toBe(
      'degraded',
    );
  });

  it('文本解码用替换字符，不把误标二进制当成失败', () => {
    expect(decodePreviewText(new Uint8Array([104, 105]))).toBe('hi');
  });
});

it('HTML 按媒体类型与后备文件名进入页面预览', () => {
  expect(previewModeOf('text/html; charset=utf-8')).toBe('html');
  expect(previewModeOf('application/xhtml+xml')).toBe('html');
  expect(previewModeOf('application/octet-stream', 'page.HTM')).toBe('html');
  expect(previewModeOf('text/plain', 'page.html')).toBe('html');
  expect(previewModeOf('application/zip', 'page.html')).toBe('degraded');
});

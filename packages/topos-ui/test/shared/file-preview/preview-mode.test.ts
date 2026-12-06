import { describe, expect, it } from 'vitest';

import { previewModeOf } from '@/shared/file-preview/model/index.js';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

describe('表格与 Word 的预览档', () => {
  it('xlsx 按媒体类型或名字走表格档，docx 走文档档', () => {
    expect(previewModeOf(XLSX, 'weekly.xlsx')).toBe('sheet');
    expect(previewModeOf('', 'weekly.xlsx')).toBe('sheet');
    expect(previewModeOf(DOCX, 'proposal.docx')).toBe('docx');
    expect(previewModeOf('application/octet-stream', 'proposal.docx')).toBe('docx');
  });

  it('ZIP 容器只在名字对得上时才兼容为对应文档', () => {
    expect(previewModeOf('application/zip', 'weekly.xlsx')).toBe('sheet');
    expect(previewModeOf('application/zip', 'proposal.docx')).toBe('docx');
    expect(previewModeOf('application/zip', 'deck.pptx')).toBe('pptx');
    expect(previewModeOf('application/zip', 'bundle.zip')).toBe('degraded');
  });

  it('CSV 保持文本档，内嵌文件卡的逐行差异不受影响', () => {
    expect(previewModeOf('text/csv', 'weekly.csv')).toBe('text');
    expect(previewModeOf('', 'weekly.csv')).toBe('text');
  });
});
